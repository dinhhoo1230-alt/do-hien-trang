'use strict';

const SurveyGeometry = (() => {
  const EPSILON = 0.00001;
  const MAX_DISTANCE = 10000000;
  const MIN_EDGE = 1;
  const pointLimit = 2000;
  const openingLimit = 100;
  const pointWallReferenceLabels = {
    'inside-left': 'Mặt trong · Phòng bên trái hướng đo',
    'inside-right': 'Mặt trong · Phòng bên phải hướng đo',
    center: 'Tim tường'
  };
  const validPointCoordinate = value => Number.isFinite(value) && Math.abs(value) <= MAX_DISTANCE;
  const validPoint = point => Array.isArray(point) && point.length === 3 && point.every(validPointCoordinate);
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const nextIndex = (i, points) => (i + 1) % points.length;

  function parseNumber(value) {
    const number = String(value ?? '').trim().replace(',', '.');
    return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(number) ? Number(number) : NaN;
  }

  function parseDistance(value, defaultUnit = 'mm') {
    const match = String(value ?? '').trim().match(/^([+]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(mm|cm|m|in|ft)?$/i);
    if (!match) return NaN;
    const units = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
    const mm = parseNumber(match[1]) * units[(match[2] || defaultUnit).toLowerCase()];
    return mm >= MIN_EDGE && mm <= MAX_DISTANCE ? mm : NaN;
  }

  function signedArea(points) {
    return points.reduce((sum, point, index) => {
      const next = points[nextIndex(index, points)];
      return sum + point[0] * next[1] - next[0] * point[1];
    }, 0) / 2;
  }

  function segmentsIntersect(a, b, c, d) {
    const abC = cross(a, b, c);
    const abD = cross(a, b, d);
    const cdA = cross(c, d, a);
    const cdB = cross(c, d, b);
    const onSegment = (p, u, v) => p.every((value, i) =>
      value >= Math.min(u[i], v[i]) - EPSILON && value <= Math.max(u[i], v[i]) + EPSILON);
    const touches = (turn, point, u, v) => Math.abs(turn) < EPSILON && onSegment(point, u, v);
    return ((abC > EPSILON && abD < -EPSILON || abD > EPSILON && abC < -EPSILON) &&
      (cdA > EPSILON && cdB < -EPSILON || cdB > EPSILON && cdA < -EPSILON)) ||
      touches(abC, c, a, b) || touches(abD, d, a, b) || touches(cdA, a, c, d) || touches(cdB, b, c, d);
  }

  function validOutline(points) {
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const afterA = nextIndex(i, points);
      const b = points[afterA];
      const c = points[nextIndex(afterA, points)];
      const dot = (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]);
      if (distance(a, b) < MIN_EDGE || Math.abs(cross(a, b, c)) < EPSILON && dot > 0) return false;
      for (let j = i + 2; j < points.length; j++) {
        const afterJ = nextIndex(j, points);
        if (afterJ !== i && segmentsIntersect(a, b, points[j], points[afterJ])) return false;
      }
    }
    return Math.abs(signedArea(points)) >= 1;
  }

  function edgeMeasurement(edge, index) {
    return { length: parseDistance(edge.length), heading: index === 0 ? 0 : parseNumber(edge.heading) };
  }

  function traceEdges(edges) {
    const points = [[0, 0]];
    for (const [index, edge] of edges.entries()) {
      const { length, heading } = edgeMeasurement(edge, index);
      if (!Number.isFinite(length) || !Number.isFinite(heading) || Math.abs(heading) > 360) break;
      const [x, y] = points.at(-1);
      const radians = heading * Math.PI / 180;
      points.push([x + length * Math.cos(radians), y + length * Math.sin(radians)]);
    }
    return points;
  }

  function outline(room) {
    if (room.shape === 'rectangle') {
      const length = parseDistance(room.length);
      const width = parseDistance(room.width);
      if (!Number.isFinite(length) || !Number.isFinite(width)) {
        return { error: 'Nhập chiều dài và chiều rộng hợp lệ (từ 1 mm).' };
      }
      return { points: [[0, 0], [length, 0], [length, width], [0, width]] };
    }
    const tolerance = parseNumber(room.tolerance);
    if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 500) {
      return { error: 'Dung sai khép kín phải nằm trong khoảng 0–500 mm.', points: [[0, 0]] };
    }
    if (room.edges.length < 3) return { error: 'Đường bao cần ít nhất 3 cạnh.', points: [[0, 0]] };
    const points = traceEdges(room.edges);
    if (points.length !== room.edges.length + 1) {
      return { error: 'Nhập độ dài và hướng hợp lệ cho tất cả các cạnh.', points };
    }
    const gap = distance(points[0], points.at(-1));
    if (gap > tolerance + EPSILON) {
      return { error: 'Đường bao chưa khép kín trong dung sai. Kiểm tra lại cạnh hoặc hướng.', points, gap, rawEnd: points.at(-1) };
    }
    const closed = points.slice(0, -1);
    if (!validOutline(closed)) {
      return { error: 'Đường bao có cạnh giao nhau, cạnh quay ngược hoặc diện tích quá nhỏ.', points, gap };
    }
    return { points: signedArea(closed) > 0 ? closed : [...closed].reverse(), traverse: closed, gap, rawEnd: points.at(-1) };
  }

  function offsetOutline(points, thickness) {
    return points.map((point, i) => {
      const previous = points[(i + points.length - 1) % points.length];
      const next = points[nextIndex(i, points)];
      const lengthBefore = distance(previous, point);
      const lengthAfter = distance(point, next);
      const normalBefore = [(point[1] - previous[1]) / lengthBefore, (previous[0] - point[0]) / lengthBefore];
      const normalAfter = [(next[1] - point[1]) / lengthAfter, (point[0] - next[0]) / lengthAfter];
      const divisor = 1 + normalBefore[0] * normalAfter[0] + normalBefore[1] * normalAfter[1];
      return point.map((coordinate, axis) => coordinate + thickness * (normalBefore[axis] + normalAfter[axis]) / divisor);
    });
  }

  function triangulate(points) {
    const remaining = points.map((_, index) => index);
    const triangles = [];
    while (remaining.length > 3) {
      const ear = remaining.findIndex((center, i) => {
        const before = remaining[(i + remaining.length - 1) % remaining.length];
        const after = remaining[(i + 1) % remaining.length];
        const [a, b, c] = [before, center, after].map(index => points[index]);
        if (cross(a, b, c) <= EPSILON) return false;
        return !remaining.some(index => index !== before && index !== center && index !== after &&
          cross(a, b, points[index]) >= -EPSILON &&
          cross(b, c, points[index]) >= -EPSILON &&
          cross(c, a, points[index]) >= -EPSILON);
      });
      if (ear === -1) throw new Error('Không chia được mặt sàn. Hãy kiểm tra các góc của đường bao.');
      triangles.push([remaining[(ear + remaining.length - 1) % remaining.length], remaining[ear], remaining[(ear + 1) % remaining.length]]);
      remaining.splice(ear, 1);
    }
    triangles.push(remaining);
    return triangles;
  }

  function prism(name, kind, points, bottom, top) {
    const size = points.length;
    const vertices = [...points.map(point => [...point, bottom]), ...points.map(point => [...point, top])];
    const ring = points.map((_, index) => index);
    const quad = size === 4 && points.every((point, i) =>
      cross(point, points[(i + 1) % size], points[(i + 2) % size]) > EPSILON);
    const cap = quad ? [ring] : triangulate(points);
    const sides = points.map((_, index) => {
      const next = nextIndex(index, points);
      return [index, next, next + size, index + size];
    });
    return { name, kind, vertices, solidFaces: [[...ring].reverse(), ...sides, ring.map(index => index + size)], faces: [
      ...cap.map(indices => [...indices].reverse()),
      ...sides,
      ...cap.map(indices => indices.map(index => index + size))
    ] };
  }

  function build(room, profile = outline(room)) {
    if (profile.error) return { error: profile.error };
    const height = parseDistance(room.height);
    const thickness = parseDistance(room.wall);
    const slab = parseDistance(room.slab);
    if (![height, thickness, slab].every(Number.isFinite)) {
      return { error: 'Nhập chiều cao, dày tường và dày sàn hợp lệ (từ 1 mm).' };
    }
    const inner = profile.points;
    const outer = offsetOutline(inner, thickness);
    const wallProfiles = inner.map((point, i) => {
      const j = nextIndex(i, inner);
      return [point, outer[i], outer[j], inner[j]];
    });
    if (outer.some(point => point.some(coordinate => !Number.isFinite(coordinate))) ||
        !validOutline(outer) || signedArea(outer) <= signedArea(inner) ||
        wallProfiles.some(points => !validOutline(points) || signedArea(points) <= 0)) {
      return { error: 'Độ dày tường không vừa với đường bao. Hãy chỉnh độ dày hoặc kiểm tra các góc.' };
    }
    try {
      const meshes = [prism('Sàn', 'floor', inner, -slab, 0), ...wallProfiles.map((points, i) =>
        prism('Tường ' + (i + 1), 'wall', points, -slab, height))];
      return { meshes, inner, outer, height, slab, area: signedArea(inner), perimeter: inner.reduce(
        (sum, point, index) => sum + distance(point, inner[nextIndex(index, inner)]), 0) };
    } catch (error) {
      return { error: error.message };
    }
  }

  function buildMeasured(room) {
    if (room.shape === 'rectangle') return build(room);
    const points = traceEdges(room.edges);
    const count = points.length - 1;
    if (!count) return { error: 'Nhập độ dài Cạnh 1 để xác định điểm bắt đầu.' };

    const complete = count === room.edges.length;
    const gap = complete ? distance(points[0], points.at(-1)) : undefined;
    const ring = points.slice(0, -1);
    if (gap <= EPSILON && validOutline(ring)) {
      const closed = build(room, { points: signedArea(ring) > 0 ? ring : ring.reverse() });
      if (!closed.error) return closed;
    }

    const height = parseDistance(room.height);
    const thickness = parseDistance(room.wall);
    const linesOnly = !Number.isFinite(height) || !Number.isFinite(thickness);
    const outward = signedArea(points) < 0 ? -1 : 1;
    const meshes = points.slice(0, -1).map((start, index) => {
      const end = points[index + 1];
      if (linesOnly) {
        return { name: 'Cạnh ' + (index + 1), vertices: [[...start, 0], [...end, 0]], solidFaces: [] };
      }
      const length = distance(start, end);
      const dx = (end[1] - start[1]) / length * thickness * outward;
      const dy = (start[0] - end[0]) / length * thickness * outward;
      const footprint = [start, [start[0] + dx, start[1] + dy], [end[0] + dx, end[1] + dy], end];
      return prism('Tường ' + (index + 1), 'wall', outward > 0 ? footprint : footprint.reverse(), 0, height);
    });
    return { meshes, gap, linesOnly, firstMissingEdge: complete ? undefined : count + 1, needsFloorBoundary: true };
  }

  function pointPathError({ points, pointPathStart }) {
    if (points !== undefined && (!Array.isArray(points) || points.length > pointLimit || !points.every(validPoint))) {
      return 'Tệp chứa điểm 3D không hợp lệ.';
    }
    if (pointPathStart !== undefined && (!Number.isInteger(pointPathStart) ||
        pointPathStart < 0 || pointPathStart >= (points?.length ?? 0))) {
      return 'Tệp chứa đường đo nối điểm không hợp lệ.';
    }
  }

  function validPointWallReference(value) {
    return value === undefined || typeof value === 'string' && Object.hasOwn(pointWallReferenceLabels, value);
  }

  function pointWallReference(room) {
    return room.pointWallReference ?? (room.pointPathStart === undefined ? 'inside-left' : 'center');
  }

  function pointWallCenterOffset(room, thickness) {
    const reference = pointWallReference(room);
    if (reference === 'center') return 0;
    return thickness / 2 * (reference === 'inside-left' ? -1 : 1);
  }

  function validPointOpenings(openings) {
    return openings === undefined || Array.isArray(openings) && openings.length <= openingLimit && openings.every(opening =>
      opening && Number.isInteger(opening.wall) && opening.wall >= 0 && opening.wall < pointLimit - 1 &&
      validPoint(opening.start) && validPoint(opening.end) && ['start', 'end'].includes(opening.anchor) &&
      ['offset', 'sill', 'width', 'height'].every(key => Number.isFinite(opening[key]) && opening[key] >= 0 &&
        opening[key] <= 2 * MAX_DISTANCE * Math.SQRT2));
  }

  function pointSegments({ points = [], pointPathStart }) {
    const segments = [];
    if (pointPathStart === undefined) return segments;
    for (let index = pointPathStart; index < points.length - 1; index++) {
      const start = points[index];
      const end = points[index + 1];
      const length = distance(start, end);
      if (length >= MIN_EDGE) segments.push({ index, start, end, length });
    }
    return segments;
  }

  function pointLeg({ points = [], pointPathStart }, index) {
    if (pointPathStart === undefined || !Number.isInteger(index) || index < pointPathStart || index >= points.length - 1) return;
    const start = points[index];
    const end = points[index + 1];
    const vector = end.map((value, axis) => value - start[axis]);
    const length = Math.hypot(...vector);
    if (length > 0) return { start, end, vector, length };
  }

  function resizePointLeg(room, index, length) {
    const leg = pointLeg(room, index);
    if (!leg) return { error: 'Đoạn đã chọn không còn trên đường đo.' };
    if (!validPointCoordinate(length) || length < MIN_EDGE) return { error: 'Nhập chiều dài hợp lệ từ 1 mm.' };
    const end = leg.vector.map((component, axis) => Math.round((leg.start[axis] + component * length / leg.length) * 100) / 100);
    const move = end.map((coordinate, axis) => coordinate - leg.end[axis]);
    const points = room.points.map((point, i) => {
      if (i <= index) return point;
      return i === index + 1 ? end : point.map((coordinate, axis) => coordinate + move[axis]);
    });
    if (!points.every(validPoint)) return { error: 'Chiều dài mới đưa điểm ra ngoài phạm vi tọa độ.' };

    const changes = { points };
    const previousWalls = new Map(pointSegments(room).map(wall => [wall.index, wall]));
    const nextWalls = new Map(pointSegments({ ...room, points }).map(wall => [wall.index, wall]));
    const movedWall = reference => reference && reference.wall >= index && openingOnSegment(reference, previousWalls.get(reference.wall))
      ? nextWalls.get(reference.wall) : undefined;

    if (room.pointOpenings?.length) {
      const rebased = room.pointOpenings.map(opening => {
        const wall = movedWall(opening);
        if (!wall) return opening;
        const offset = opening.wall === index && opening.anchor === 'end' ?
          opening.offset + wall.length - previousWalls.get(opening.wall).length : opening.offset;
        return { ...opening, offset, start: wall.start, end: wall.end };
      });
      const height = parseDistance(room.height);
      if (!validPointOpenings(rebased)) return { error: 'Chiều dài mới đưa kích thước ô cửa ra ngoài phạm vi lưu.' };
      for (const [i, opening] of room.pointOpenings.entries()) {
        const previous = previousWalls.get(opening.wall);
        if (opening.wall < index || !openingOnSegment(opening, previous)) continue;
        const current = rebased[i];
        const wall = nextWalls.get(opening.wall);
        if (!wall || current.offset < 0 || (!pointOpeningError(opening, previous, height, room.pointOpenings) &&
            pointOpeningError(current, wall, height, rebased))) {
          return { error: 'Chiều dài mới không còn phù hợp với ô cửa ' + (i + 1) + '. Kiểm tra vị trí ô cửa trước.' };
        }
      }
      changes.pointOpenings = rebased;
    }
    if (room.openingDrafts?.length) {
      changes.openingDrafts = room.openingDrafts.map(draft => {
        const wall = movedWall(draft.wall);
        return wall ? { ...draft, wall: { wall: wall.index, start: wall.start, end: wall.end } } : draft;
      });
    }
    return { changes };
  }

  function openingOnSegment(opening, segment) {
    return segment && opening.wall === segment.index && segment.start.every((value, axis) => value === opening.start[axis]) &&
      segment.end.every((value, axis) => value === opening.end[axis]);
  }

  function openingBoundsError(opening, segment, height) {
    if (!openingOnSegment(opening, segment)) return 'Đoạn tường đã thay đổi. Chọn lại tường cho ô cửa.';
    if (!Number.isFinite(height)) return 'Nhập chiều cao thông thủy trong Thông số đo.';
    if (opening.width < MIN_EDGE || opening.height < MIN_EDGE) return 'Nhập chiều rộng và chiều cao ô chờ từ 1 mm.';
    if (opening.offset <= EPSILON || opening.offset + opening.width >= segment.length - EPSILON) {
      return 'Chừa phần tường ở cả hai bên ô cửa. Kiểm tra khoảng cách từ mốc và chiều rộng.';
    }
    if (opening.sill <= EPSILON || opening.sill + opening.height >= height - EPSILON) {
      return 'Chừa phần tường ở trên và dưới ô cửa. Kiểm tra cao độ đáy và chiều cao ô chờ.';
    }
  }

  function pointOpeningError(opening, segment, height, others) {
    return openingBoundsError(opening, segment, height) || (others.some(other =>
      other !== opening && !openingBoundsError(other, segment, height) &&
      opening.offset <= other.offset + other.width + EPSILON && other.offset <= opening.offset + opening.width + EPSILON &&
      opening.sill <= other.sill + other.height + EPSILON && other.sill <= opening.sill + opening.height + EPSILON)
      ? 'Ô cửa chạm hoặc chồng lên ô cửa khác trên tường này.' : undefined);
  }

  function wallWithOpenings(name, length, height, openings, position, thickness) {
    const axis = (size, start, span) => [...new Set([0, size, ...openings.flatMap(opening =>
      [opening[start], opening[start] + opening[span]])])].sort((a, b) => a - b);
    const xs = axis(length, 'offset', 'width');
    const zs = axis(height, 'sill', 'height');
    const cells = Array.from({ length: xs.length - 1 }, () => new Uint8Array(zs.length - 1).fill(1));
    for (const { offset, sill, width, height: openingHeight } of openings) {
      const lastX = xs.indexOf(offset + width);
      const firstZ = zs.indexOf(sill);
      const lastZ = zs.indexOf(sill + openingHeight);
      for (let i = xs.indexOf(offset); i < lastX; i++) cells[i].fill(0, firstZ, lastZ);
    }

    const vertices = [];
    const indices = new Map();
    const faces = [];
    function vertex(x, z, side) {
      const key = (x * zs.length + z) * 2 + side;
      if (!indices.has(key)) {
        indices.set(key, vertices.length);
        vertices.push(position(xs[x], (side - 0.5) * thickness, zs[z]));
      }
      return indices.get(key);
    }
    for (let x = 0; x < cells.length; x++) {
      for (let z = 0; z < cells[x].length; z++) {
        if (!cells[x][z]) continue;
        const corners = [[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]];
        const front = corners.map(([i, j]) => vertex(i, j, 0));
        const rear = corners.map(([i, j]) => vertex(i, j, 1));
        faces.push(front, [...rear].reverse());
        // Close exposed cell edges around the perimeter and through the openings.
        const neighbors = [cells[x][z - 1], cells[x + 1]?.[z], cells[x][z + 1], cells[x - 1]?.[z]];
        neighbors.forEach((solid, edge) => {
          const next = (edge + 1) % 4;
          if (!solid) faces.push([front[next], front[edge], rear[edge], rear[next]]);
        });
      }
    }
    return { name, kind: 'wall', vertices, solidFaces: faces, faces, tiled: true };
  }

  function buildPointWalls(room) {
    const { pointPathStart, pointOpenings = [] } = room;
    const height = parseDistance(room.height);
    const thickness = parseDistance(room.wall);
    const segments = pointSegments(room);
    const issues = new Map();
    const walls = new Map(segments.map(segment => [segment.index, segment]));
    const openings = new Map();
    for (const [index, opening] of pointOpenings.entries()) {
      const error = pointOpeningError(opening, walls.get(opening.wall), height, pointOpenings);
      if (error) issues.set(index, error);
      else {
        if (!openings.has(opening.wall)) openings.set(opening.wall, []);
        openings.get(opening.wall).push(opening);
      }
    }
    const preview = { meshes: [], height, thickness, segments, openings, issues, footprints: [] };
    if (!Number.isFinite(height) || !Number.isFinite(thickness)) {
      return { ...preview, needsDimensions: segments.length > 0 };
    }
    const center = pointWallCenterOffset(room, thickness);
    const half = thickness / 2;
    for (const segment of segments) {
      const { index, start: [x, y], end: [endX, endY], length } = segment;
      const ux = (endX - x) / length;
      const uy = (endY - y) / length;
      const position = (along, across, z) => [x + along * ux - (across + center) * uy,
        y + along * uy + (across + center) * ux, z];
      const name = 'Tường ' + (index - pointPathStart + 1);
      const holes = openings.get(index);
      const footprint = [position(0, half, 0), position(0, -half, 0), position(length, -half, 0), position(length, half, 0)];
      preview.footprints.push(footprint);
      preview.meshes.push(holes?.length ? wallWithOpenings(name, length, height, holes, position, thickness) :
        prism(name, 'wall', footprint.map(point => point.slice(0, 2)), 0, height));
    }
    return preview;
  }

  function pointExportModel(room) {
    const preview = buildPointWalls(room);
    if (preview.issues.size) return { error: 'Kiểm tra lại các ô cửa đã đánh dấu trước khi xuất tường đo nối điểm.' };
    if (preview.needsDimensions) return { error: 'Nhập chiều cao thông thủy và độ dày tường để xuất.' };
    if (!preview.meshes.length) return { error: 'Ghi ít nhất một đoạn tường để xuất.' };
    return preview;
  }

  function escapeXml(value) {
    return String(value).replace(/[<>&"']/g, character =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[character]);
  }

  function collada(name, meshes) {
    const geometries = meshes.map(({ name, vertices, faces }, index) => {
      const id = 'part-' + index;
      const coordinates = vertices.flat().map(value => Number(value.toFixed(6))).join(' ');
      return '<geometry id="' + id + '" name="' + escapeXml(name) + '"><mesh>' +
        '<source id="' + id + '-positions"><float_array id="' + id + '-array" count="' + vertices.length * 3 + '">' +
        coordinates + '</float_array><technique_common><accessor source="#' + id + '-array" count="' +
        vertices.length + '" stride="3"><param name="X" type="float"/><param name="Y" type="float"/>' +
        '<param name="Z" type="float"/></accessor></technique_common></source>' +
        '<vertices id="' + id + '-vertices"><input semantic="POSITION" source="#' + id + '-positions"/></vertices>' +
        '<polylist count="' + faces.length + '"><input semantic="VERTEX" source="#' + id + '-vertices" offset="0"/>' +
        '<vcount>' + faces.map(face => face.length).join(' ') + '</vcount><p>' + faces.flat().join(' ') +
        '</p></polylist></mesh></geometry>';
    });
    const nodes = meshes.map(({ name }, i) => '<node id="object-' + i + '" name="' + escapeXml(name) +
      '"><instance_geometry url="#part-' + i + '"/></node>');
    const now = new Date().toISOString();
    return '<?xml version="1.0" encoding="utf-8"?>\n<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">\n' +
      '<asset><contributor><authoring_tool>Đo Hiện Trạng</authoring_tool></contributor><created>' + now +
      '</created><modified>' + now + '</modified><unit name="millimeter" meter="0.001"/><up_axis>Z_UP</up_axis></asset>\n' +
      '<library_geometries>' + geometries.join('\n') + '</library_geometries>\n' +
      '<library_visual_scenes><visual_scene id="survey"><node id="room" name="' + escapeXml(name) +
      '">' + nodes.join('\n') + '</node></visual_scene></library_visual_scenes><scene><instance_visual_scene url="#survey"/></scene>\n</COLLADA>\n';
  }

  return {
    build, buildMeasured, buildPointWalls, pointExportModel, outline, collada, parseDistance, parseNumber, edgeMeasurement,
    pointLimit, openingLimit, validPointCoordinate, pointPathError, validPointOpenings, pointSegments, openingOnSegment, pointOpeningError,
    pointWallReference, validPointWallReference, pointWallCenterOffset, pointWallReferenceLabels, pointLeg, resizePointLeg
  };
})();

if (typeof module !== 'undefined') module.exports = SurveyGeometry;
