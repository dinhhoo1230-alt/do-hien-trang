'use strict';

const SurveyProject = (() => {
  const storageKey = 'do-hien-trang-project-v1';
  const roomLimit = 150;
  const edgeLimit = 100;
  const { pointLimit, openingLimit, validPointCoordinate, pointPathError, validPointOpenings, validPointWallReference } = SurveyGeometry;
  const dimensionKeys = ['length', 'width', 'height', 'wall', 'slab', 'tolerance'];
  const openingFields = ['offset', 'sill', 'width', 'height'];

  const id = () => window.crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

  function newRoom(name) {
    return { id: id(), name, shape: 'rectangle', length: '', width: '', height: '', wall: '150', slab: '100', tolerance: '20',
      edges: Array.from({ length: 4 }, (_, index) => ({ length: '', heading: String(index * 90) })), demo: false };
  }

  function sampleProject() {
    const living = { ...newRoom('Phòng khách mẫu'), length: '5400', width: '3900', height: '2850', demo: true };
    const kitchen = { ...newRoom('Bếp chữ L mẫu'), shape: 'polygon', height: '2700', demo: true,
      edges: [[4600, 0], [2100, 90], [2100, 180], [1600, 90], [2500, 180], [3700, 270]]
        .map(([length, heading]) => ({ length: String(length), heading: String(heading) })) };
    return { version: 1, name: 'Khảo sát mẫu', active: living.id, rooms: [living, kitchen] };
  }

  function validOpeningDrafts(drafts, count) {
    if (drafts === undefined) return true;
    const validPoint = point => Array.isArray(point) && point.length === 3 && point.every(validPointCoordinate);
    return Array.isArray(drafts) && drafts.length <= count + 1 && count <= openingLimit &&
      new Set(drafts.map(draft => draft?.index)).size === drafts.length && drafts.every(draft =>
        draft && Number.isInteger(draft.index) && draft.index >= -1 && draft.index < count &&
        ['start', 'end'].includes(draft.anchor) &&
        (draft.field === undefined || openingFields.includes(draft.field)) &&
        (draft.wall === null || (draft.wall && Number.isInteger(draft.wall.wall) && draft.wall.wall >= 0 &&
          draft.wall.wall < pointLimit - 1 && validPoint(draft.wall.start) && validPoint(draft.wall.end))) &&
        openingFields.every(key => typeof draft.values?.[key] === 'string' && draft.values[key].length <= 32));
  }

  function validateProject(data) {
    const textOf = (value, max = 80) => typeof value === 'string' && value.length <= max;
    if (data?.version !== 1 || !textOf(data.name) || !Array.isArray(data.rooms) ||
        !data.rooms.length || data.rooms.length > roomLimit) throw new Error('Tệp không đúng định dạng dự phòng.');
    const seen = new Set();
    for (const room of data.rooms) {
      if (!room || !textOf(room.name) || !textOf(room.id) || !room.id || seen.has(room.id) ||
          !['rectangle', 'polygon'].includes(room.shape) || !dimensionKeys.every(key => textOf(room[key], 32)) ||
          typeof room.demo !== 'boolean' || !Array.isArray(room.edges) || room.edges.length < 3 || room.edges.length > edgeLimit ||
          !room.edges.every(edge => edge && textOf(edge.length, 32) && textOf(edge.heading, 32))) {
        throw new Error('Tệp chứa dữ liệu không gian không hợp lệ.');
      }
      const pathError = pointPathError(room);
      if (pathError) throw new Error(pathError);
      if (!validPointOpenings(room.pointOpenings)) throw new Error('Tệp chứa dữ liệu ô cửa sổ không hợp lệ.');
      if (!validOpeningDrafts(room.openingDrafts, room.pointOpenings?.length ?? 0)) {
        throw new Error('Tệp chứa bản nháp ô cửa sổ không hợp lệ.');
      }
      if (!validPointWallReference(room.pointWallReference)) throw new Error('Tệp chứa mốc đo tường không hợp lệ.');
      if (!SurveyStairs.validStairs(room.stairs)) throw new Error('Tệp chứa dữ liệu cầu thang không hợp lệ.');
      if (room.pointStation !== undefined && (!room.pointStation || !validPointCoordinate(room.pointStation.height) ||
          room.pointStation.height < 0 || typeof room.pointStation.simulated !== 'boolean' ||
          (room.pointStation.manual !== undefined && typeof room.pointStation.manual !== 'boolean') ||
          (room.pointStation.aimAxis !== undefined && !['top', 'camera'].includes(room.pointStation.aimAxis)))) {
        throw new Error('Tệp chứa mốc đo 3D không hợp lệ.');
      }
      seen.add(room.id);
    }
    if (!seen.has(data.active)) data.active = data.rooms[0].id;
    return data;
  }

  function load() {
    try {
      const stored = localStorage.getItem(storageKey);
      return { project: stored ? validateProject(JSON.parse(stored)) : sampleProject() };
    } catch {
      return { project: sampleProject(), loadFailed: true };
    }
  }

  function save(project) {
    localStorage.setItem(storageKey, JSON.stringify(project));
  }

  function removeEdge(room, index) {
    // Keep the remaining angles relative to the first edge in previously calibrated rooms.
    if (index === 0 && room.headingReference) {
      const offset = SurveyGeometry.parseNumber(room.edges[1].heading);
      for (const edge of room.edges.slice(1)) {
        const angle = SurveyGeometry.parseNumber(edge.heading) - offset;
        const rounded = Math.round(angle * 10) / 10;
        edge.heading = Number.isFinite(angle) ? String(Number(SurveyOrientation.normalize(rounded).toFixed(1))) : '';
      }
      delete room.headingReference;
    }
    room.edges.splice(index, 1);
  }

  return { newRoom, validate: validateProject, load, save, removeEdge, roomLimit, edgeLimit, pointLimit, validPointCoordinate, openingFields };
})();
