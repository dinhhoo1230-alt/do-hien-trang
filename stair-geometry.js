'use strict';

const SurveyStairs = (() => {
  const geometry = typeof SurveyGeometry === 'undefined' ? require('./geometry') : SurveyGeometry;
  const stairLimit = 20;
  const stepLimit = 80;
  const epsilon = 1e-6;
  const sources = ['outline', 'survey'];
  const directions = ['forward', 'back', 'in'];
  const plus = ([x, y], [dx, dy], scale) => [x + dx * scale, y + dy * scale];
  const xy = point => point.slice(0, 2);
  const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const same = (a, b) => a.every((value, axis) => Math.abs(value - b[axis]) <= epsilon);
  const validNumber = (value, min = 1) => geometry.validPointCoordinate(value) && value >= min;
  const optionalSize = value => value === null || validNumber(value);
  const validXY = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
  const indexValue = value => Number.isInteger(value) && value >= 0 && value < geometry.pointLimit;

  function validPlacement(place) {
    if (place === null) return true;
    if (!place || !sources.includes(place.source) || !validXY(place.start) || !validXY(place.end) || length(place.start, place.end) < 1) return false;
    if (place.mode === 'points') return indexValue(place.first) && indexValue(place.last) && place.first !== place.last;
    return place.mode === 'wall' && indexValue(place.edge) && ['left', 'right'].includes(place.side) &&
      ['start', 'end'].includes(place.anchor) && directions.includes(place.direction) &&
      Number.isFinite(place.offset) && place.offset >= 0 && place.offset <= length(place.start, place.end) + epsilon && validNumber(place.gap, 0);
  }

  function validStair(stair) {
    return stair && [stair.width, stair.checkRise, stair.checkRun].every(optionalSize) &&
      Array.isArray(stair.steps) && stair.steps.length >= 2 && stair.steps.length <= stepLimit &&
      stair.steps.every((step, index) => step && optionalSize(step.rise) && optionalSize(step.run) &&
        (index !== stair.steps.length - 1 || step.run === null)) && validPlacement(stair.placement);
  }

  function validStairs(stairs) {
    return stairs === undefined || Array.isArray(stairs) && stairs.length <= stairLimit && stairs.every(validStair);
  }

  function references(room, source, profile) {
    if (source === 'survey') {
      const points = (room.points ?? []).map((point, index) => ({ index, xy: xy(point) }));
      const walls = geometry.pointSegments(room).map(segment => ({
        index: segment.index, start: xy(segment.start), end: xy(segment.end), length: segment.length,
        startIndex: segment.index, endIndex: segment.index + 1
      }));
      const thickness = geometry.parseDistance(room.wall);
      return { points, walls, faceOffset: thickness / 2, wallCenterOffset: geometry.pointWallCenterOffset(room, thickness) };
    }
    profile ??= geometry.outline(room);
    if (profile.error) return { points: [], walls: [], faceOffset: 0 };
    const ring = profile.traverse ?? profile.points;
    const inside = ring === profile.points ? 'left' : 'right';
    const points = ring.map((point, index) => ({ index, xy: point }));
    const walls = ring.map((point, index) => {
      const next = (index + 1) % ring.length;
      return { index, start: point, end: ring[next], length: length(point, ring[next]), startIndex: index, endIndex: next, inside };
    });
    return { points, walls, faceOffset: 0 };
  }

  function placementGeometry(place, width, refs) {
    if (!place) return { error: 'Đặt vị trí cầu thang trên mặt bằng.' };
    if (place.mode === 'points') {
      const start = refs.points.find(point => point.index === place.first)?.xy;
      const end = refs.points.find(point => point.index === place.last)?.xy;
      if (!start || !end || !same(start, place.start) || !same(end, place.end)) {
        return { error: 'Điểm tham chiếu đã thay đổi. Đặt lại vị trí cầu thang.' };
      }
      const span = length(start, end);
      return { center: start, axis: [(end[0] - start[0]) / span, (end[1] - start[1]) / span] };
    }
    const wall = refs.walls.find(item => item.index === place.edge);
    if (!wall || !same(wall.start, place.start) || !same(wall.end, place.end)) {
      return { error: 'Đoạn tường đã thay đổi. Chọn lại tường cho cầu thang.' };
    }
    if (!Number.isFinite(refs.faceOffset)) return { error: 'Nhập độ dày tường trước khi đặt theo mặt tường đo nối điểm.' };
    const along = [(wall.end[0] - wall.start[0]) / wall.length, (wall.end[1] - wall.start[1]) / wall.length];
    const sign = (wall.inside ?? place.side) === 'left' ? 1 : -1;
    const inward = [-along[1] * sign, along[0] * sign];
    const faceOffset = refs.faceOffset + (refs.wallCenterOffset ?? 0) * sign;
    const faceStart = plus(wall.start, inward, faceOffset);
    const faceEnd = plus(wall.end, inward, faceOffset);
    const projected = plus(faceStart, along, place.offset);
    const near = plus(projected, inward, place.gap);
    const inwardStair = place.direction === 'in';
    return {
      center: plus(near, inward, inwardStair ? 0 : width / 2),
      axis: inwardStair ? inward : along.map(value => value * (place.direction === 'back' ? -1 : 1)),
      faceStart, faceEnd, projected, near, anchor: place.anchor === 'start' ? faceStart : faceEnd
    };
  }

  function moveSurveyStairs(room, points, edge) {
    if (!room.stairs?.length) return { changes: {} };
    const previous = references(room, 'survey');
    const next = references({ ...room, points }, 'survey');
    const stairs = [];
    for (const [index, stair] of room.stairs.entries()) {
      const place = stair.placement;
      let placement = place;
      if (place?.source === 'survey' && place.mode === 'wall' && place.edge >= edge) {
        const before = previous.walls.find(wall => wall.index === place.edge);
        if (before && same(before.start, place.start) && same(before.end, place.end)) {
          const after = next.walls.find(wall => wall.index === place.edge);
          if (after) {
            const offset = place.edge === edge && place.anchor === 'end' ? place.offset + after.length - before.length : place.offset;
            placement = { ...place, start: after.start, end: after.end, offset: Math.max(0, offset) };
            if (offset < -epsilon) placement = null;
          } else {
            placement = null;
          }
        }
      } else if (place?.source === 'survey' && place.mode === 'points' && (place.first > edge || place.last > edge)) {
        const start = room.points[place.first];
        const end = room.points[place.last];
        if (start && end && same(xy(start), place.start) && same(xy(end), place.end)) {
          placement = { ...place, start: xy(points[place.first]), end: xy(points[place.last]) };
        }
      }
      if (placement !== place && (!placement || !validPlacement(placement))) {
        return { error: 'Chiều dài mới không còn phù hợp với vị trí cầu thang ' + (index + 1) + '.' };
      }
      stairs.push(placement === place ? stair : { ...stair, placement });
    }
    return { changes: { stairs } };
  }

  function dimensions(stair) {
    const { steps, width } = stair;
    const rises = steps.map(step => step.rise);
    const runs = steps.slice(0, -1).map(step => step.run);
    const missingRises = rises.filter(value => value === null).length;
    const missingRuns = runs.filter(value => value === null).length;
    return {
      width, missingRises, missingRuns,
      rise: missingRises ? null : rises.reduce((sum, value) => sum + value, 0),
      run: missingRuns ? null : runs.reduce((sum, value) => sum + value, 0)
    };
  }

  function section(stair) {
    let x = 0;
    let z = 0;
    const points = [[x, z]];
    for (const { rise, run } of stair.steps) {
      if (rise === null) break;
      z += rise;
      points.push([x, z]);
      if (run === null) break;
      x += run;
      points.push([x, z]);
    }
    return points;
  }

  function buildStair(stair, pose, index, stats = dimensions(stair)) {
    const [ux, uy] = pose.axis;
    const [x, y] = pose.center;
    const width = stair.width;
    const at = (along, side, z = 0) => [x + along * ux - side * uy, y + along * uy + side * ux, z];
    const profile = section(stair);
    const half = width / 2;
    const vertices = profile.flatMap(([run, rise]) => [at(run, -half, rise), at(run, half, rise)]);
    const faces = profile.slice(1).map((_, index) => {
      const first = index * 2;
      return [first, first + 2, first + 3, first + 1];
    });
    const ends = [at(0, 0), at(stats.run, 0)];
    const footprint = [at(0, -half), at(stats.run, -half), at(stats.run, half), at(0, half)];
    const treads = profile.slice(2, -1).filter((_, index) => index % 2 === 0)
      .map(([run]) => [at(run, -half), at(run, half)]);
    const name = 'Cầu thang ' + (index + 1);
    return { mesh: { name, kind: 'stair', vertices, faces, solidFaces: faces }, footprint, treads, ends };
  }

  function layout(room, source, profile, draft, draftIndex) {
    let refs;
    const meshes = [];
    const plans = [];
    const issues = new Map();
    let highlight;
    for (const [index, stair] of (room.stairs ?? []).entries()) {
      if (draft && index === draftIndex) continue;
      if (stair.placement?.source !== source) continue;
      add(stair, index, false);
    }
    if (draft?.placement?.source === source) add(draft, draftIndex < 0 ? (room.stairs?.length ?? 0) : draftIndex, true);
    return { meshes, plans, issues, highlight };

    function add(stair, index, selected) {
      const stats = dimensions(stair);
      const complete = stats.rise !== null && stats.run !== null && stats.width !== null;
      refs ??= references(room, source, profile);
      const pose = placementGeometry(stair.placement, stair.width ?? 0, refs);
      if (pose.error) {
        if (complete) issues.set(index, pose.error);
        return;
      }
      if (selected) highlight = pose;
      if (!complete) return;
      const { mesh, ...plan } = buildStair(stair, pose, index, stats);
      meshes.push(mesh);
      plans.push(plan);
    }
  }

  function exportModel(room, source) {
    const stairModel = layout(room, source);
    if (stairModel.issues.size) return { error: 'Đặt lại vị trí các cầu thang có mốc đã thay đổi trước khi xuất.' };
    const base = source === 'survey' ? geometry.pointExportModel(room) : geometry.build(room);
    if (base.error) return base;
    return { ...base, meshes: [...base.meshes, ...stairModel.meshes] };
  }

  return { validStairs, validStair, references, placementGeometry, dimensions, section, layout, exportModel, stairLimit, stepLimit, moveSurveyStairs };
})();

if (typeof module !== 'undefined') module.exports = SurveyStairs;
