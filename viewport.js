'use strict';

class SurveyViewport {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.mode = '3d';
    this.pointPlan = false;
    this.cut = true;
    this.fit();
    new ResizeObserver(() => this.draw()).observe(canvas);
    window.screen.orientation?.addEventListener('change', () => {
      if (this.mode === 'points' && this.pointPlan) this.draw();
    });
    canvas.addEventListener('pointerdown', event => {
      if (this.drag || event.button !== 0 || !event.isPrimary) return;
      canvas.setPointerCapture(event.pointerId);
      this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    });
    canvas.addEventListener('pointermove', event => {
      const drag = this.drag;
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) <= 8) return;
      drag.moved = true;
      if (this.topDown) return;
      this.azimuth += dx * 0.009;
      this.elevation = Math.max(0.12, Math.min(1.43, this.elevation + dy * 0.009));
      drag.x = event.clientX;
      drag.y = event.clientY;
      this.queueDraw();
    });
    const endDrag = event => {
      if (this.drag?.id === event.pointerId) this.drag = null;
    };
    canvas.addEventListener('pointerup', event => {
      const drag = this.drag;
      if (drag?.id !== event.pointerId) return;
      endDrag(event);
      if (drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 8) return;
      const { left, right, top, bottom } = canvas.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) return;
      canvas.dispatchEvent(new CustomEvent('survey-pick', { detail: event }));
    });
    canvas.addEventListener('lostpointercapture', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('wheel', event => {
      if (this.mode === 'plan' || (this.mode === '3d' && (!this.model || this.model.error) && !this.outlineStairs?.meshes.length)) return;
      event.preventDefault();
      this.zoomBy(event.deltaY > 0 ? 0.9 : 1.1);
    }, { passive: false });
  }

  update(model, profile) {
    this.model = model;
    this.profile = profile;
    this.updateModelOrbit();
    this.draw();
  }

  updateModelOrbit() {
    const meshes = [...(this.model?.meshes ?? []), ...(this.outlineStairs?.meshes ?? [])];
    this.modelOrbit = meshes.length ? this.orbitBounds(meshes.flatMap(mesh => mesh.vertices)) : undefined;
  }

  setStairs(outline, survey) {
    this.outlineStairs = outline;
    this.surveyStairs = survey;
    this.updateModelOrbit();
    const { points, origin, ray, pathStart, preview } = this.pointSurvey ?? {};
    this.setPointSurvey(points, origin, ray, pathStart, preview);
    if (this.mode !== 'points') this.draw();
  }

  setMode(mode) {
    this.mode = mode;
    this.canvas.classList.toggle('plan', this.topDown);
    this.fit();
  }

  get topDown() {
    return this.mode === 'plan' || (this.mode === 'points' && this.pointPlan);
  }

  setPointPlan(plan) {
    this.pointPlan = plan;
    this.drag = null;
    this.canvas.classList.toggle('plan', this.topDown);
    this.draw();
  }

  fit() {
    this.drag = null;
    this.zoom = 1;
    this.azimuth = this.mode === 'points' ? Math.PI / 4 : -0.65;
    this.elevation = 0.61;
    this.draw();
  }

  zoomBy(factor) {
    this.zoom = Math.max(0.6, Math.min(3, this.zoom * factor));
    this.draw();
  }

  setPointSurvey(points = [], origin, ray, pathStart, preview) {
    const walls = preview?.meshes ?? [];
    const stairs = this.surveyStairs?.meshes;
    const previous = this.pointSurvey;
    const last = points.at(-1);
    const sameOrigin = previous?.origin === origin || origin?.every((value, axis) => value === previous?.origin?.[axis]);
    const station = origin ?? [0, 0, 0];
    const orbit = previous?.points === points && previous.last === last && sameOrigin && previous.walls === walls && previous.stairs === stairs
      ? previous.orbit
      : this.orbitBounds([...points, station, [station[0], station[1], 0], ...walls.flatMap(wall => wall.vertices),
        ...(stairs ?? []).flatMap(stair => stair.vertices)]);
    this.pointSurvey = { points, origin, ray, pathStart, walls, stairs, last, orbit, preview };
    if (this.mode === 'points') {
      if (this.drag) this.queueDraw();
      else this.draw();
    }
  }

  setOpeningSelection(index) {
    if (this.openingSelection === index) return;
    this.openingSelection = index;
    if (this.mode === 'points') this.draw();
  }

  findPointWall(clientX, clientY) {
    if (this.mode !== 'points') return;
    return this.findFace(clientX, clientY) ?? this.findWall(this.pointWallScreens, clientX, clientY);
  }

  findPointLeg(clientX, clientY) {
    if (this.mode !== 'points') return;
    return this.findFace(clientX, clientY) ?? this.findWall(this.pointLegScreens, clientX, clientY);
  }

  findOutlineEdge(clientX, clientY) {
    if (this.mode === 'points') return;
    return this.findFace(clientX, clientY) ?? this.findWall(this.outlineEdgeScreens, clientX, clientY);
  }

  findStairWall(source, clientX, clientY) {
    if (source === 'survey') return this.findPointWall(clientX, clientY);
    if (!this.profile?.error) return this.findOutlineEdge(clientX, clientY);
  }

  screenPoint(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return [(clientX - rect.left) * this.canvas.clientWidth / rect.width,
      (clientY - rect.top) * this.canvas.clientHeight / rect.height];
  }

  findFace(clientX, clientY) {
    const [x, y] = this.screenPoint(clientX, clientY);
    let nearest = 10;
    let nearbyWall;
    for (let index = this.pickFaces.length - 1; index >= 0; index--) {
      const { polygon, wall } = this.pickFaces[index];
      let inside = false;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [ax, ay] = polygon[i];
        const [bx, by] = polygon[j];
        if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) inside = !inside;
        if (!this.topDown && wall !== undefined) {
          const distance = this.segmentDistance(x, y, polygon[i], polygon[j]);
          if (distance < nearest) {
            nearest = distance;
            nearbyWall = wall;
          }
        }
      }
      if (inside) return wall;
    }
    return nearbyWall;
  }

  findWall(edges, clientX, clientY) {
    const [x, y] = this.screenPoint(clientX, clientY);
    let nearest = 26;
    let match;
    for (const { index, start, end } of edges ?? []) {
      const distance = this.segmentDistance(x, y, start, end);
      if (distance < nearest) {
        nearest = distance;
        match = index;
      }
    }
    return match;
  }

  segmentDistance(x, y, [ax, ay], [bx, by]) {
    const dx = bx - ax;
    const dy = by - ay;
    const squared = dx * dx + dy * dy;
    if (squared < 0.01) return Infinity;
    const fraction = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / squared));
    return Math.hypot(x - ax - fraction * dx, y - ay - fraction * dy);
  }

  get screenAngle() {
    return window.screen.orientation?.angle ?? 0;
  }

  queueDraw() {
    if (this.drawRequest !== undefined) return;
    this.drawRequest = requestAnimationFrame(() => {
      this.drawRequest = undefined;
      this.draw();
    });
  }

  draw() {
    const { canvas, context: ctx } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    this.outlineEdgeScreens = [];
    this.pointWallScreens = [];
    this.pointLegScreens = [];
    this.pickFaces = [];
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * density);
    const pixelHeight = Math.round(height * density);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = 'round';
    if (this.mode === 'points') this.drawPointSurvey(width, height);
    else if (this.mode === 'plan' && this.profile?.points?.length > 1) this.drawPlan(width, height);
    else if (this.mode === '3d' && this.model && (!this.model.error || this.outlineStairs?.meshes.length)) this.drawModel(width, height);
    else if (this.mode === '3d' && this.profile?.points?.length > 1) this.drawOutlineWire(width, height);
    else {
      ctx.textAlign = 'center';
      ctx.font = '600 15px "Segoe UI", sans-serif';
      ctx.fillStyle = '#4b5774';
      ctx.fillText('Nhập kích thước để xem hình', width / 2, height / 2, width - 24);
    }
  }

  fitProjection(points, width, height, padding) {
    const xs = points.map(point => point[0]);
    const ys = points.map(point => point[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    const scale = this.zoom * Math.min(Math.max(width - padding * 2, 40) / Math.max(maxX - minX, 1),
      Math.max(height - padding * 2, 40) / Math.max(maxY - minY, 1));
    return ([x, y]) => [width / 2 + (x - (minX + maxX) / 2) * scale, height / 2 + (y - (minY + maxY) / 2) * scale];
  }

  orbitBounds(points) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const point of points) {
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], point[axis]);
        max[axis] = Math.max(max[axis], point[axis]);
      }
    }
    const center = min.map((value, axis) => (value + max[axis]) / 2);
    let radius = 1;
    for (const [x, y, z] of points) radius = Math.max(radius, Math.hypot(x - center[0], y - center[1], z - center[2]));
    return { center, radius };
  }

  fitOrbit(orbit, project, width, height) {
    const [centerX, centerY] = project(orbit?.center ?? [0, 0, 0]);
    const padding = width > 600 ? 66 : 44;
    const span = Math.max(40, Math.min(width, height) - 2 * padding);
    const scale = this.zoom * span / (2 * (orbit?.radius ?? 1));
    return ([x, y]) => [width / 2 + (x - centerX) * scale, height / 2 + (y - centerY) * scale];
  }

  path(points, closed = true) {
    this.context.beginPath();
    points.forEach(([x, y], index) => index === 0 ? this.context.moveTo(x, y) : this.context.lineTo(x, y));
    if (closed) this.context.closePath();
  }

  drawPlan(width, height) {
    const ctx = this.context;
    const { points, error, gap, rawEnd } = this.profile;
    const project = ([x, y]) => [x, -y];
    const outer = this.model?.outer ?? points;
    const stairPoints = this.outlineStairs?.plans.flatMap(plan => plan.footprint) ?? [];
    const fit = this.fitProjection([...outer, ...stairPoints].map(project), width, height, height <= 240 ? 33 : width > 460 ? 78 : 52);
    const innerScreen = points.map(point => fit(project(point)));
    const outerScreen = outer.map(point => fit(project(point)));
    if (!error) {
      this.path(outerScreen);
      ctx.fillStyle = '#aaa6fa';
      ctx.fill();
      this.path(innerScreen);
      ctx.fillStyle = '#f5f5ff';
      ctx.fill();
      if (this.model?.outer) {
        this.pickFaces = this.outlineWallIndices(points).map((wall, index) => {
          const next = (index + 1) % points.length;
          return { wall, polygon: [innerScreen[index], outerScreen[index], outerScreen[next], innerScreen[next]] };
        });
      }
    }
    this.path(innerScreen, !error);
    ctx.lineWidth = error ? 2 : 1.5;
    ctx.strokeStyle = error ? '#9a4e16' : '#594bb6';
    ctx.stroke();
    const edgeCount = error ? points.length - 1 : points.length;
    ctx.font = '600 12px "Segoe UI", sans-serif';
    ctx.lineWidth = 1;
    for (let i = 0; i < edgeCount; i++) {
      const next = (i + 1) % points.length;
      const [a, b] = [innerScreen[i], innerScreen[next]];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      if (length < 28) continue;
      const [nx, ny] = [-dy / length, dx / length];
      const offset = 18;
      const start = [a[0] + nx * offset, a[1] + ny * offset];
      const end = [b[0] + nx * offset, b[1] + ny * offset];
      ctx.strokeStyle = '#7475a2';
      this.path([a, start, end, b], false);
      ctx.stroke();
      const label = Math.hypot(points[next][0] - points[i][0], points[next][1] - points[i][1])
        .toLocaleString('vi-VN', { maximumFractionDigits: 1 });
      this.label(label, (start[0] + end[0]) / 2 + nx * 3, (start[1] + end[1]) / 2 + ny * 3);
    }
    ctx.fillStyle = error ? '#9a4e16' : '#5145ac';
    for (const [x, y] of innerScreen) {
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    const traverse = this.profile.traverse ?? points;
    const screen = point => fit(project(point));
    this.drawOutlineSelection(traverse, edgeCount, screen);
    if (rawEnd && gap >= 0.01) {
      const ends = [screen(traverse[0]), screen(rawEnd)];
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#9a4e16';
      ctx.setLineDash([3, 3]);
      this.path(ends, false);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const end of ends) {
        ctx.beginPath();
        ctx.arc(...end, 6, 0, 2 * Math.PI);
        ctx.stroke();
      }
    }
    this.drawStairPlan(this.outlineStairs, screen);
  }

  drawOutlineWire(width, height) {
    const { points, error } = this.profile;
    const traverse = this.profile.traverse ?? points;
    const project = this.projection3d();
    const vertices = traverse.map(([x, y]) => [x, y, 0]);
    const fit = this.fitOrbit(this.orbitBounds(vertices), project, width, height);
    const screen = ([x, y]) => fit(project([x, y, 0]));
    this.path(traverse.map(screen), !error);
    this.context.strokeStyle = error ? '#9a4e16' : '#594bb6';
    this.context.lineWidth = 2;
    this.context.stroke();
    this.drawOutlineSelection(traverse, error ? traverse.length - 1 : traverse.length, screen);
    this.drawAxes(project, height);
  }

  drawOutlineSelection(traverse, count, screen) {
    this.outlineEdgeScreens = traverse.slice(0, count).map((start, index) => ({
      index, start: screen(start), end: screen(traverse[(index + 1) % traverse.length])
    }));
    const selected = this.outlineEdgeScreens[this.outlineSelection];
    if (!selected) return;
    const { start, end } = selected;
    const ctx = this.context;
    this.path([start, end], false);
    ctx.strokeStyle = '#3328a9';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.save();
    ctx.translate((start[0] + end[0]) / 2, (start[1] + end[1]) / 2);
    ctx.rotate(Math.atan2(end[1] - start[1], end[0] - start[0]));
    this.path([[8, 0], [-4, -5], [-4, 5]]);
    ctx.fillStyle = '#3328a9';
    ctx.fill();
    ctx.restore();
  }

  drawStairPlan(layout, screen) {
    const ctx = this.context;
    for (const { footprint, treads, ends } of layout?.plans ?? []) {
      this.path(footprint.map(screen));
      ctx.fillStyle = '#f6e6d2';
      ctx.fill();
      ctx.strokeStyle = '#845328';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.lineWidth = 0.75;
      for (const tread of treads) {
        this.path(tread.map(screen), false);
        ctx.stroke();
      }
      const [start, end] = ends.map(screen);
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const length = Math.hypot(dx, dy);
      if (length < 15) continue;
      const at = fraction => [start[0] + dx * fraction, start[1] + dy * fraction];
      const tip = at(0.88);
      const barb = at(0.88 - 7 / length);
      this.path([at(0.12), tip], false);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      this.path([[barb[0] - dy * 4 / length, barb[1] + dx * 4 / length], tip,
        [barb[0] + dy * 4 / length, barb[1] - dx * 4 / length]], false);
      ctx.stroke();
    }
    const selected = layout?.highlight;
    if (!selected?.faceStart) return;
    this.path([selected.faceStart, selected.faceEnd].map(screen), false);
    ctx.strokeStyle = '#4833a9';
    ctx.lineWidth = 3;
    ctx.stroke();
    if (!selected.anchor) return;
    this.path([selected.anchor, selected.projected, selected.near].map(screen), false);
    ctx.strokeStyle = '#805225';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#805225';
    for (const point of [selected.anchor, selected.near]) {
      ctx.beginPath();
      ctx.arc(...screen(point), 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  label(text, x, y) {
    const ctx = this.context;
    const width = ctx.measureText(text).width + 10;
    ctx.fillStyle = '#f8f9ff';
    ctx.fillRect(x - width / 2, y - 9, width, 18);
    ctx.fillStyle = '#424063';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
    ctx.textBaseline = 'alphabetic';
  }

  projection3d() {
    const sa = Math.sin(this.azimuth);
    const ca = Math.cos(this.azimuth);
    const se = Math.sin(this.elevation);
    const ce = Math.cos(this.elevation);
    return ([x, y, z]) => [x * ca - y * sa, -(x * sa + y * ca) * se - z * ce,
      (x * sa + y * ca) * ce - z * se];
  }

  pointProjection() {
    if (!this.pointPlan) return this.projection3d();
    const angle = this.screenAngle * Math.PI / 180;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    return ([x, y, z]) => [x * sine - y * cosine, -x * cosine - y * sine, z];
  }

  drawPointWallPlan(preview, projected, fit) {
    const ctx = this.context;
    for (const { index, length } of preview?.segments ?? []) {
      const start = fit(projected[index]);
      const end = fit(projected[index + 1]);
      const at = distance => start.map((value, axis) => value + (end[axis] - value) * distance / length);
      for (const opening of preview.openings.get(index) ?? []) {
        this.path([at(opening.offset), at(opening.offset + opening.width)], false);
        ctx.strokeStyle = '#eeecff';
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.strokeStyle = '#4833a9';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  drawPointSurvey(width, height) {
    const ctx = this.context;
    const { points = [], origin: station, ray, pathStart, walls = [], stairs = [], orbit, preview } = this.pointSurvey ?? {};
    const project = this.pointProjection();
    const [originX, originY] = station ?? [0, 0];
    const floor = project([originX, originY, 0]);
    const projectedStation = station ? project(station) : floor;
    const projected = points.map(project);
    const stairPoints = this.surveyStairs?.plans.flatMap(plan => plan.footprint).map(project) ?? [];
    const wallFootprints = this.pointPlan ? (preview?.footprints ?? []).map(footprint => footprint.map(project)) : [];
    const fit = this.pointPlan ? this.fitProjection([floor, projectedStation, ...projected, ...wallFootprints.flat(), ...stairPoints], width, height, 78) :
      this.fitOrbit(orbit, project, width, height);
    for (const footprint of wallFootprints) {
      this.path(footprint.map(fit));
      ctx.fillStyle = '#dcd5f7';
      ctx.fill();
    }
    if (!this.pointPlan && (walls.length || stairs.length)) {
      const meshes = [...walls, ...stairs];
      this.drawMeshFaces(meshes, meshes.map(mesh => mesh.vertices.map(project)), fit,
        preview?.segments.map(segment => segment.index) ?? [], this.openingSelection ?? this.pointSelection);
    }
    const base = fit(floor);
    const origin = fit(projectedStation);
    if (!this.pointPlan && station && station[2] !== 0) {
      ctx.setLineDash([4, 4]);
      this.path([base, origin], false);
      ctx.strokeStyle = '#7775a8';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (pathStart !== undefined && pathStart < projected.length - 1) {
      this.path(projected.slice(pathStart).map(fit), false);
      ctx.strokeStyle = '#6558ba';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    this.pointWallScreens = (preview?.segments ?? []).map(({ index }) => ({
      index, start: fit(projected[index]), end: fit(projected[index + 1])
    }));
    if (pathStart !== undefined) {
      this.pointLegScreens = projected.slice(pathStart, -1).map((start, i) => ({
        index: pathStart + i, start: fit(start), end: fit(projected[pathStart + i + 1])
      }));
    }
    const selected = this.pointLegScreens.find(({ index }) => index === (this.openingSelection ?? this.pointSelection));
    if (selected) {
      this.path([selected.start, selected.end], false);
      ctx.strokeStyle = '#4833a9';
      ctx.lineWidth = 5;
      ctx.stroke();
    }
    if (this.pointPlan) this.drawPointWallPlan(preview, projected, fit);
    if (this.pointPlan) this.drawStairPlan(this.surveyStairs, point => fit(project([point[0], point[1], 0])));
    for (const [index, point] of projected.entries()) {
      const [x, y] = fit(point);
      ctx.beginPath();
      ctx.arc(x, y, index === points.length - 1 ? 5 : 3, 0, Math.PI * 2);
      ctx.fillStyle = index === points.length - 1 ? '#a64714' : '#5145ac';
      ctx.fill();
    }
    if (ray) {
      const [dx, dy] = project(ray);
      ctx.save();
      ctx.translate(...origin);
      ctx.rotate(Math.atan2(dy, dx));
      const length = 64 * Math.hypot(dx, dy);
      if (length > 7) {
        this.path([[0, 0], [length, 0]], false);
        ctx.strokeStyle = '#3328a9';
        ctx.lineWidth = 3;
        ctx.stroke();
        this.path([[length - 8, -5], [length + 2, 0], [length - 8, 5]]);
        ctx.fillStyle = '#3328a9';
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(...origin, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#3328a9';
    ctx.fill();
    this.drawAxes(project, height);
  }

  outlineWallIndices(inner) {
    const traverse = this.profile.traverse;
    // The solid ring is counterclockwise, while the survey keeps the entered order.
    const indices = traverse && traverse !== inner ? new Map(traverse.map((point, index) => [point, index])) : undefined;
    return inner.map((_, index) => indices ? indices.get(inner[(index + 1) % inner.length]) : index);
  }

  drawModel(width, height) {
    const ctx = this.context;
    const { meshes: roomMeshes = [], inner, outer, height: wallHeight } = this.model;
    const meshes = [...roomMeshes, ...(this.outlineStairs?.meshes ?? [])];
    const project = this.projection3d();
    const sa = Math.sin(this.azimuth);
    const ca = Math.cos(this.azimuth);
    const projected = meshes.map((mesh, index) => {
      if (mesh.kind !== 'wall' || !this.cut) return mesh.vertices.map(project);
      const [a, b] = [inner[index - 1], inner[index % inner.length]];
      const near = ((b[1] - a[1]) * sa - (b[0] - a[0]) * ca) < -0.001;
      return mesh.vertices.map(([x, y, z]) => project([x, y, near && z > 0 ? Math.min(wallHeight * 0.16, 450) : z]));
    });
    const fit = this.fitOrbit(this.modelOrbit, project, width, height);
    const shadow = outer?.map(([x, y]) => {
      const [screenX, screenY] = fit(project([x, y, -this.model.slab]));
      return [screenX + 5, screenY + 9];
    });
    if (shadow) {
      this.path(shadow);
      ctx.shadowColor = '#23265248';
      ctx.shadowBlur = 22;
      ctx.fillStyle = '#32346c22';
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    const wallIndices = [undefined, ...this.outlineWallIndices(inner ?? [])];
    this.drawMeshFaces(meshes, projected, fit, wallIndices, this.outlineSelection);
    this.drawAxes(project, height);
  }

  drawMeshFaces(meshes, projected, fit, wallIndices, selection) {
    const ctx = this.context;
    const faces = meshes.flatMap((mesh, i) => mesh.faces.map(face => {
      const points = face.map(index => projected[i][index]);
      const [a, b, c] = points;
      const winding = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const original = face.map(index => mesh.vertices[index]);
      const horizontal = original.every(point => point[2] === original[0][2]);
      const depth = points.reduce((sum, point) => sum + point[2], 0) / points.length;
      const dx = original[1][0] - original[0][0];
      const dy = original[1][1] - original[0][1];
      const lighting = (dy - dx * 0.55) / Math.max(Math.hypot(dx, dy), 1);
      return { points, winding, depth, horizontal, lighting, kind: mesh.kind, tiled: mesh.tiled,
        wall: mesh.kind === 'wall' ? wallIndices[i] : undefined };
    })).filter(face => face.winding < -0.0001).sort((a, b) => b.depth - a.depth);
    ctx.lineWidth = 1;
    for (const face of faces) {
      const polygon = face.points.map(fit);
      this.pickFaces.push({ polygon, wall: face.wall });
      this.path(polygon);
      if (face.wall !== undefined && face.wall === selection) ctx.fillStyle = face.horizontal ? '#c8bdf6' : '#6451bd';
      else if (face.kind === 'floor') ctx.fillStyle = face.horizontal ? '#e2e0fe' : '#9f98dc';
      else if (face.kind === 'stair') ctx.fillStyle = face.horizontal ? '#f4d2a8' : '#bb824f';
      else if (face.horizontal) ctx.fillStyle = '#eeeaff';
      else ctx.fillStyle = face.lighting > 0 ? '#aca5ef' : '#8074d4';
      ctx.fill();
      if (face.kind === 'wall' || face.kind === 'stair' || !face.horizontal) {
        ctx.strokeStyle = face.kind === 'stair' ? '#845328' : face.tiled ? ctx.fillStyle : '#5146a3a0';
        ctx.stroke();
      }
    }
  }

  drawAxes(project, height) {
    const ctx = this.context;
    const origin = [35, height - 65];
    const axes = [
      [[1, 0, 0], 'X', '#a33d47'],
      [[0, 1, 0], 'Y', '#157455'],
      [[0, 0, 1], 'Z', '#444fba']
    ];
    ctx.font = '700 11px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2;
    for (const [axis, label, color] of axes) {
      const [x, y] = project(axis);
      if (Math.hypot(x, y) < 0.001) continue;
      this.path([origin, [origin[0] + x * 22, origin[1] + y * 22]], false);
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(label, origin[0] + x * 31, origin[1] + y * 31);
    }
    ctx.textBaseline = 'alphabetic';
  }
}
