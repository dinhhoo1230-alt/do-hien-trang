'use strict';

function createSurveyWindowTool({ $, room, viewport, fmt, switchPointView, onDraft, onSave, beforeOpen, persist, isPersisted, toast }) {
  const geometry = SurveyGeometry;
  const panel = $('opening-panel');
  const trigger = $('opening-tool');
  const form = $('opening-form');
  const wallSelect = $('opening-wall');
  const anchorSelect = $('opening-anchor');
  const existingSelect = $('opening-existing');
  const elevation = $('opening-elevation');
  const ctx = elevation.getContext('2d');
  const fields = SurveyProject.openingFields;
  const input = key => $('opening-' + key);
  let preview;
  let segment;
  let wallReference = null;
  let editingIndex = -1;
  let anchor = 'start';
  let candidate;
  const openings = () => room().pointOpenings ?? [];
  const drafts = () => room().openingDrafts ?? [];
  const currentDraft = () => drafts().find(item => item.index === editingIndex);
  const mm = distance => fmt(distance, 2) + ' mm';

  function storeDrafts(items) {
    if (items.length) room().openingDrafts = items;
    else delete room().openingDrafts;
  }

  function renderDraftStatus() {
    const count = drafts().length;
    trigger.textContent = count ? 'Ô cửa sổ · ' + count + ' nháp' : '+ Ô cửa sổ';
    const status = $('opening-draft-status');
    const hasDraft = !!currentDraft();
    status.hidden = !hasDraft;
    $('opening-discard').hidden = !hasDraft;
    const message = !hasDraft ? '' : isPersisted() ? 'Đã lưu nháp trong trình duyệt' : 'Chưa lưu được nháp · Hãy tải bản dự phòng';
    if (status.textContent !== message) status.textContent = message;
  }

  function rememberDraft(field = currentDraft()?.field) {
    storeDrafts([...drafts().filter(item => item.index !== editingIndex), {
      index: editingIndex, wall: wallReference, anchor, field,
      values: Object.fromEntries(fields.map(key => [key, input(key).value]))
    }]);
    persist();
    renderDraftStatus();
  }

  function drawElevation() {
    const width = elevation.clientWidth;
    const height = elevation.clientHeight;
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    elevation.width = Math.round(width * density);
    elevation.height = Math.round(height * density);
    ctx.setTransform(elevation.width / width, 0, 0, elevation.height / height, 0, 0);
    if (!segment || !Number.isFinite(preview.height)) return;

    const scale = Math.min((width - 36) / segment.length, (height - 48) / preview.height);
    const wallWidth = segment.length * scale;
    const wallHeight = preview.height * scale;
    const left = (width - wallWidth) / 2;
    const top = (height - wallHeight) / 2 - 7;
    const bottom = top + wallHeight;
    ctx.fillStyle = '#dcd5f7';
    ctx.strokeStyle = '#7767ad';
    ctx.fillRect(left, top, wallWidth, wallHeight);
    ctx.strokeRect(left, top, wallWidth, wallHeight);
    function drawHole(opening, selected) {
      const x = left + opening.offset * scale;
      const y = bottom - (opening.sill + opening.height) * scale;
      ctx.fillStyle = '#f4f2ff';
      ctx.strokeStyle = selected ? '#4d36a7' : '#7767ad';
      ctx.lineWidth = selected ? 2 : 1;
      ctx.fillRect(x, y, opening.width * scale, opening.height * scale);
      ctx.strokeRect(x, y, opening.width * scale, opening.height * scale);
    }
    for (const opening of preview.openings.get(segment.index) ?? []) {
      if (!candidate || opening !== openings()[editingIndex]) drawHole(opening, false);
    }
    const origin = anchor === 'start' ? left : left + wallWidth;
    if (candidate) {
      drawHole(candidate, true);
      const nearOffset = anchor === 'start' ? candidate.offset : segment.length - candidate.offset - candidate.width;
      const edge = origin + nearOffset * scale * (anchor === 'start' ? 1 : -1);
      const sillY = bottom - candidate.sill * scale;
      ctx.strokeStyle = '#4d36a7';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(origin, bottom);
      ctx.lineTo(edge, bottom);
      ctx.lineTo(edge, sillY);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#4d36a7';
    ctx.beginPath();
    ctx.arc(origin, bottom, 4, 0, 2 * Math.PI);
    ctx.fill();
    ctx.font = '600 12px "Segoe UI", sans-serif';
    ctx.textBaseline = 'top';
    ctx.textAlign = anchor === 'start' ? 'left' : 'right';
    const originLabel = 'Mốc · Điểm ' + (segment.index + (anchor === 'start' ? 1 : 2));
    ctx.fillText(originLabel, Math.max(6, Math.min(origin, width - 6)), bottom + 8);
  }

  function draft() {
    const values = Object.fromEntries(fields.map(key => [key, geometry.parseNumber(input(key).value)]));
    if (!segment) return { error: wallReference || openings()[editingIndex] ?
      'Đoạn tường đã thay đổi. Chọn lại tường cho ô cửa.' : 'Chọn một đoạn tường đã đo.' };
    if (!Number.isFinite(preview.height) || !Number.isFinite(preview.thickness)) {
      return { error: 'Nhập chiều cao thông thủy và độ dày tường trong Thông số đo.' };
    }
    if (fields.every(key => !input(key).value.trim())) return { error: '' };
    if (Object.values(values).some(value => !Number.isFinite(value) || value < 0)) {
      return { error: 'Nhập đủ bốn kích thước hợp lệ theo mm.' };
    }
    if (editingIndex === -1 && openings().length >= geometry.openingLimit) {
      return { error: 'Không gian đã đạt giới hạn ' + geometry.openingLimit + ' ô cửa.' };
    }
    const offset = anchor === 'start' ? values.offset : segment.length - values.offset - values.width;
    const opening = { ...values, offset, wall: segment.index, start: segment.start, end: segment.end, anchor };
    const error = geometry.pointOpeningError(opening, segment, preview.height,
      openings().filter((_, index) => index !== editingIndex));
    return { opening: error ? undefined : opening, error };
  }

  function renderDraft() {
    const next = draft();
    candidate = next.opening;
    const error = $('opening-error');
    if (error.textContent !== (next.error ?? '')) error.textContent = next.error ?? '';
    error.hidden = !next.error;
    $('opening-save').disabled = !candidate;
    $('opening-3d').disabled = !candidate;
    const values = candidate ? mm(candidate.width) + ' × ' + mm(candidate.height) + ' · Đỉnh ô chờ ' + mm(candidate.sill + candidate.height) :
      segment && Number.isFinite(preview.height) ? 'Dài ' + mm(segment.length) + ' · Cao ' + mm(preview.height) : '';
    $('opening-dimensions').textContent = values;
    elevation.setAttribute('aria-label', segment ? 'Mặt đứng tường từ điểm ' + (segment.index + 1) +
      ' đến điểm ' + (segment.index + 2) + (values ? '. ' + values : '') : 'Mặt đứng tường');
    viewport.setOpeningSelection(segment?.index);
    onDraft(candidate, editingIndex);
    drawElevation();
  }

  function configureAnchor() {
    anchorSelect.replaceChildren(
      new Option('Đầu đoạn' + (segment ? ' · Điểm ' + (segment.index + 1) : ''), 'start'),
      new Option('Cuối đoạn' + (segment ? ' · Điểm ' + (segment.index + 2) : ''), 'end')
    );
    anchorSelect.value = anchor;
    anchorSelect.disabled = !segment;
  }

  function update(next) {
    preview = next;
    trigger.hidden = !preview.segments.length && !openings().length && !drafts().length;
    renderDraftStatus();
    if (panel.hidden) return;
    segment = wallReference ? preview.segments.find(item => geometry.openingOnSegment(wallReference, item)) : undefined;
    const saved = openings();
    existingSelect.replaceChildren(new Option('+ Ô cửa mới', ''), ...saved.map((opening, index) =>
      new Option('Ô cửa ' + (index + 1) + ' · Điểm ' + (opening.wall + 1) + '–' + (opening.wall + 2) +
        (preview.issues.has(index) ? ' · Cần kiểm tra' : ''), index)));
    existingSelect.value = editingIndex === -1 ? '' : String(editingIndex);
    $('opening-existing-field').hidden = !saved.length;
    $('opening-delete').hidden = editingIndex === -1;
    $('opening-pick').disabled = !preview.segments.length;
    wallSelect.replaceChildren(new Option('Chọn tường', ''), ...preview.segments.map(({ index, length }) =>
      new Option('Điểm ' + (index + 1) + '–' + (index + 2) + ' · ' + mm(length), index)));
    wallSelect.value = segment ? String(segment.index) : '';
    configureAnchor();
    renderDraft();
  }

  function chooseWall(index) {
    segment = preview.segments.find(item => item.index === index);
    wallReference = segment ? { wall: segment.index, start: segment.start, end: segment.end } : null;
    wallSelect.value = segment ? String(segment.index) : '';
    configureAnchor();
    rememberDraft();
    renderDraft();
  }

  function loadOpening(index) {
    editingIndex = index;
    const saved = openings()[index];
    const previous = currentDraft();
    const first = segment ?? preview.segments[0];
    wallReference = previous ? previous.wall : saved ? { wall: saved.wall, start: saved.start, end: saved.end } :
      first ? { wall: first.index, start: first.start, end: first.end } : null;
    anchor = previous?.anchor ?? saved?.anchor ?? 'start';
    for (const key of fields) input(key).value = previous?.values[key] ?? saved?.[key] ?? '';
    if (!previous && saved?.anchor === 'end') {
      const originalLength = Math.hypot(saved.end[0] - saved.start[0], saved.end[1] - saved.start[1]);
      input('offset').value = Number((originalLength - saved.offset - saved.width).toFixed(6));
    }
    update(preview);
  }

  function close() {
    if (panel.hidden) return;
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    viewport.canvas.classList.remove('opening-pickable');
    viewport.setOpeningSelection(undefined);
    onDraft(undefined);
    segment = undefined;
    wallReference = null;
  }

  trigger.onclick = () => {
    if (!panel.hidden) return close();
    if (trigger.hidden || !beforeOpen()) return;
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    viewport.canvas.classList.add('opening-pickable');
    const previous = drafts().at(-1);
    loadOpening(previous?.index ?? -1);
    (segment && previous?.field ? input(previous.field) : wallSelect).focus();
  };
  $('opening-close').onclick = () => { close(); trigger.focus(); };
  existingSelect.onchange = () => loadOpening(existingSelect.value === '' ? -1 : Number(existingSelect.value));
  wallSelect.onchange = () => chooseWall(wallSelect.value === '' ? undefined : Number(wallSelect.value));
  anchorSelect.onchange = () => {
    const offset = segment.length - geometry.parseNumber(input('width').value) - geometry.parseNumber(input('offset').value);
    if (Number.isFinite(offset) && offset >= 0) input('offset').value = Number(offset.toFixed(6));
    anchor = anchorSelect.value;
    rememberDraft();
    renderDraft();
  };
  $('opening-pick').onclick = () => {
    switchPointView(true);
    viewport.canvas.scrollIntoView({ block: 'nearest' });
  };
  $('opening-3d').onclick = () => {
    switchPointView(false);
    viewport.canvas.scrollIntoView({ block: 'nearest' });
  };
  viewport.canvas.addEventListener('survey-pick', ({ detail: { clientX, clientY } }) => {
    if (panel.hidden) return;
    const index = viewport.findPointWall(clientX, clientY);
    if (index === undefined) return;
    chooseWall(index);
    input('offset').focus({ preventScroll: true });
  });
  form.addEventListener('input', event => {
    const field = fields.find(key => input(key) === event.target);
    if (!field) return;
    rememberDraft(field);
    renderDraft();
  });
  form.onsubmit = event => {
    event.preventDefault();
    const { opening } = draft();
    if (!opening) return;
    const saved = room().pointOpenings ??= [];
    const wasNew = editingIndex === -1;
    storeDrafts(drafts().filter(item => item.index !== editingIndex));
    if (wasNew) editingIndex = saved.length;
    saved[editingIndex] = opening;
    const persisted = onSave();
    if (wasNew) existingSelect.focus();
    if (persisted) toast('Đã lưu ô cửa ' + (editingIndex + 1) + '.');
  };
  $('opening-discard').onclick = () => {
    if (!window.confirm('Bỏ các số đo trong bản nháp này?')) return;
    storeDrafts(drafts().filter(item => item.index !== editingIndex));
    persist();
    loadOpening(editingIndex);
    wallSelect.focus();
  };
  $('opening-delete').onclick = () => {
    if (!window.confirm('Xóa ô cửa ' + (editingIndex + 1) + ' khỏi tường?')) return;
    openings().splice(editingIndex, 1);
    storeDrafts(drafts().filter(item => item.index !== editingIndex).map(item =>
      item.index > editingIndex ? { ...item, index: item.index - 1 } : item));
    loadOpening(-1);
    onSave();
    wallSelect.focus();
    toast('Đã xóa ô cửa.');
  };
  new ResizeObserver(drawElevation).observe(elevation);
  return { close, update };
}
