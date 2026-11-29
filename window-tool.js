'use strict';

function createSurveyWindowTool({ $, room, viewport, fmt, switchPointView, onDraft, onSave, beforeOpen, toast }) {
  const geometry = SurveyGeometry;
  const panel = $('opening-panel');
  const trigger = $('opening-tool');
  const form = $('opening-form');
  const wallSelect = $('opening-wall');
  const anchorSelect = $('opening-anchor');
  const existingSelect = $('opening-existing');
  const elevation = $('opening-elevation');
  const ctx = elevation.getContext('2d');
  const fields = ['offset', 'sill', 'width', 'height'];
  const input = key => $('opening-' + key);
  let preview;
  let segment;
  let editingIndex = -1;
  let anchor = 'start';
  let candidate;
  const openings = () => room().pointOpenings ?? [];
  const mm = distance => fmt(distance, 2) + ' mm';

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
    if (!segment) return { error: openings()[editingIndex] ?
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
    trigger.hidden = !preview.segments.length && !openings().length;
    if (panel.hidden) return;
    if (segment) segment = preview.segments.find(item =>
      item.index === segment.index && item.start === segment.start && item.end === segment.end);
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
    wallSelect.value = segment ? String(segment.index) : '';
    configureAnchor();
    renderDraft();
  }

  function loadOpening(index) {
    editingIndex = index;
    const saved = openings()[index];
    segment = saved ? preview.segments.find(item => geometry.openingOnSegment(saved, item)) : segment ?? preview.segments[0];
    anchor = saved?.anchor ?? 'start';
    for (const key of fields) input(key).value = saved?.[key] ?? '';
    if (saved?.anchor === 'end') {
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
  }

  trigger.onclick = () => {
    if (!panel.hidden) return close();
    if (trigger.hidden || !beforeOpen()) return;
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    viewport.canvas.classList.add('opening-pickable');
    loadOpening(-1);
    wallSelect.focus();
  };
  $('opening-close').onclick = () => { close(); trigger.focus(); };
  existingSelect.onchange = () => loadOpening(existingSelect.value === '' ? -1 : Number(existingSelect.value));
  wallSelect.onchange = () => chooseWall(wallSelect.value === '' ? undefined : Number(wallSelect.value));
  anchorSelect.onchange = () => {
    const offset = segment.length - geometry.parseNumber(input('width').value) - geometry.parseNumber(input('offset').value);
    if (Number.isFinite(offset) && offset >= 0) input('offset').value = Number(offset.toFixed(6));
    anchor = anchorSelect.value;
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
  viewport.canvas.addEventListener('click', event => {
    if (panel.hidden || !viewport.pointPlan) return;
    const index = viewport.findPointWall(event.clientX, event.clientY);
    if (index === undefined) return;
    chooseWall(index);
    input('offset').focus({ preventScroll: true });
  });
  form.addEventListener('input', event => {
    if (event.target.tagName === 'INPUT') renderDraft();
  });
  form.onsubmit = event => {
    event.preventDefault();
    const { opening } = draft();
    if (!opening) return;
    const saved = room().pointOpenings ??= [];
    const wasNew = editingIndex === -1;
    if (wasNew) editingIndex = saved.length;
    saved[editingIndex] = opening;
    onSave();
    if (wasNew) existingSelect.focus();
    toast('Đã lưu ô cửa ' + (editingIndex + 1) + '.');
  };
  $('opening-delete').onclick = () => {
    if (!window.confirm('Xóa ô cửa ' + (editingIndex + 1) + ' khỏi tường?')) return;
    openings().splice(editingIndex, 1);
    editingIndex = -1;
    for (const key of fields) input(key).value = '';
    onSave();
    wallSelect.focus();
    toast('Đã xóa ô cửa.');
  };
  new ResizeObserver(drawElevation).observe(elevation);
  return { close, update };
}
