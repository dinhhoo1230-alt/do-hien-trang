'use strict';

function createSurveyStairTool({ $, room, viewport, fmt, getSource, showLayout, beforeOpen, onChange, onSave, toast }) {
  const get = key => $('stair-' + key);
  const panel = get('panel');
  const canvas = get('section');
  const ctx = canvas.getContext('2d');
  const stairs = () => room().stairs ?? [];
  const mm = value => fmt(value, 2) + ' mm';
  const source = get('source');
  const mode = get('placement-mode');
  const wall = get('wall');
  const anchor = get('anchor');
  const direction = get('direction');
  const first = get('first');
  const last = get('last');
  const offset = get('offset');
  const gap = get('gap');
  const blankStep = () => ({ rise: '', run: '' });
  let refs;
  let step = 0;
  let steps = [];
  let index = -1;
  let placement = null;
  let placing = false;
  let dirty = false;

  function message(key, text) {
    const item = get(key);
    if (item.textContent !== text) item.textContent = text;
    item.hidden = !text;
  }

  function sized(value) {
    return value.trim() ? SurveyGeometry.parseDistance(value) : null;
  }

  function readStair(place = placement) {
    const count = SurveyGeometry.parseNumber(get('count').value);
    if (!Number.isInteger(count) || count < 2 || count > SurveyStairs.stepLimit) return;
    return {
      width: sized(get('width').value),
      checkRise: sized(get('check-rise').value),
      checkRun: sized(get('check-run').value),
      steps: Array.from({ length: count }, (_, i) => ({
        rise: sized(steps[i]?.rise ?? ''),
        run: i < count - 1 ? sized(steps[i]?.run ?? '') : null
      })),
      placement: place
    };
  }

  function updateStep(stair) {
    const count = stair?.steps.length ?? 0;
    get('step-fields').hidden = count === 0;
    if (!count) return;
    step = Math.min(step, count - 1);
    const stepSelect = get('step');
    if (stepSelect.options.length !== count) {
      stepSelect.replaceChildren(...stair.steps.map((_, i) =>
        new Option('Bậc ' + (i + 1) + (i === count - 1 ? ' · lên sàn trên' : ''), i)));
    }
    stepSelect.value = String(step);
    const ended = step === count - 1;
    get('next').disabled = ended;
    get('going-field').hidden = ended;
    get('step-hint').textContent = ended ? 'Đo cao từ mặt bậc sát sàn trên đến mặt sàn trên.' :
      'Đo ngang từ mũi bậc này đến mũi bậc kế.';
    for (const field of ['rise', 'run']) {
      const value = field === 'run' && ended ? '' : steps[step]?.[field] ?? '';
      if (get(field).value !== value) get(field).value = value;
    }
  }

  function drawSection() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.font = '600 12px "Segoe UI", sans-serif';
    ctx.fillStyle = '#514774';
    ctx.textAlign = 'center';
    const stair = readStair();
    const points = SurveyStairs.validStair(stair) ? SurveyStairs.section(stair) : [];
    if (points.length < 2) {
      ctx.fillText('Nhập số đo từ bậc đầu để xem mặt cắt', width / 2, height / 2, width - 24);
      canvas.setAttribute('aria-label', 'Mặt cắt cầu thang đang chờ số đo bậc đầu');
      return;
    }
    const stats = SurveyStairs.dimensions(stair);
    const [run, rise] = points.at(-1);
    const scale = Math.min((width - 48) / Math.max(run, 1), (height - 62) / Math.max(rise, 1));
    const left = (width - run * scale) / 2;
    const base = (height + rise * scale) / 2;
    const project = ([x, z]) => [left + x * scale, base - z * scale];
    const path = (line, color, lineWidth) => {
      ctx.beginPath();
      line.forEach((point, i) => i ? ctx.lineTo(...project(point)) : ctx.moveTo(...project(point)));
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };
    path(points, '#7755a5', 1.7);
    const selected = points.slice(step * 2, step * 2 + 3);
    if (selected.length > 1) path(selected, '#aa632e', 4);
    ctx.fillText('Sàn dưới', Math.max(34, left), base + 19);
    const endX = Math.min(width - 32, left + run * scale);
    ctx.fillText(stats.rise !== null && stats.run !== null ? 'Sàn trên' : 'Đo đến đây', endX, base - rise * scale - 9);
    canvas.setAttribute('aria-label', 'Mặt cắt cầu thang. ' + get('summary').textContent);
  }

  function readPlacement() {
    if (mode.value === 'points') {
      const a = refs.points.find(point => String(point.index) === first.value);
      const b = refs.points.find(point => String(point.index) === last.value);
      if (!a || !b || Math.hypot(b.xy[0] - a.xy[0], b.xy[1] - a.xy[1]) < 1) {
        return { error: 'Chọn hai điểm có vị trí khác nhau trên mặt bằng.' };
      }
      return { place: { mode: 'points', source: source.value, first: a.index, last: b.index, start: a.xy, end: b.xy } };
    }
    const segment = selectedWall();
    if (!segment) return { error: refs.walls.length ? 'Chọn một đoạn tường.' : 'Nhập đường bao hoặc ghi đoạn tường trước.' };
    const entered = SurveyGeometry.parseNumber(offset.value);
    const clearance = SurveyGeometry.parseNumber(gap.value);
    if (!Number.isFinite(entered) || entered < 0 || entered > segment.length + 1e-6) {
      return { error: 'Khoảng cách từ mốc phải nằm trong đoạn tường ' + mm(segment.length) + '.' };
    }
    if (!SurveyGeometry.validPointCoordinate(clearance) || clearance < 0) return { error: 'Nhập khoảng hở hợp lệ từ 0 mm.' };
    if (!Number.isFinite(refs.faceOffset)) return { error: 'Nhập độ dày tường trong Thông số đo.' };
    return { place: {
      mode: 'wall', source: source.value, edge: segment.index, start: segment.start, end: segment.end,
      anchor: anchor.value, side: segment.inside ?? get('side').value, direction: direction.value,
      offset: anchor.value === 'end' ? Math.max(0, segment.length - entered) : Math.min(segment.length, entered), gap: clearance
    } };
  }

  const selectedWall = () => refs.walls.find(item => String(item.index) === wall.value);
  const pointName = i => (source.value === 'survey' ? 'Điểm ' : 'Góc ') + (i + 1);

  function setOptions(select, choices, value) {
    select.replaceChildren(...choices.map(([label, optionValue]) => new Option(label, optionValue)));
    if (value !== undefined && [...select.options].some(option => option.value === String(value))) select.value = value;
  }

  function updateWallChoices(anchorValue = anchor.value, directionValue = direction.value) {
    const edge = selectedWall();
    const a = edge ? pointName(edge.startIndex) : 'Đầu tường';
    const b = edge ? pointName(edge.endIndex) : 'Cuối tường';
    setOptions(anchor, [[a, 'start'], [b, 'end']], anchorValue);
    setOptions(direction, [['Dọc tường về ' + b.toLowerCase(), 'forward'], ['Dọc tường về ' + a.toLowerCase(), 'back'],
      ['Vuông góc, vào phía đặt thang', 'in']], directionValue);
  }

  function refreshReferences(wallIndex = wall.value, firstIndex = first.value, lastIndex = last.value) {
    refs = SurveyStairs.references(room(), source.value);
    setOptions(wall, [['Chọn tường', ''], ...refs.walls.map(item => [
      pointName(item.startIndex) + ' – ' + pointName(item.endIndex).toLowerCase() + ' · ' + mm(item.length), item.index
    ])], wallIndex);
    const points = [['Chọn điểm', ''], ...refs.points.map(item => [pointName(item.index), item.index])];
    setOptions(first, points, firstIndex);
    setOptions(last, points, lastIndex);
    updateWallChoices();
  }

  function renderPlacement() {
    const wallMode = mode.value === 'wall';
    get('wall-fields').hidden = !wallMode;
    get('point-fields').hidden = wallMode;
    get('side-field').hidden = source.value !== 'survey';
    get('wall-hint').textContent = direction.value === 'in' ?
      'Đo dọc tường đến hình chiếu của tim bậc đầu. Khe hở đo đến mép trước của bậc đầu.' :
      'Đo dọc tường đến hình chiếu của mép bậc đầu sát tường. Nhập 0 mm nếu thang áp tường.';
    const result = readPlacement();
    get('place-apply').disabled = !result.place;
    message('place-error', result.error ?? '');
  }

  function savedPlacementError(stair) {
    return stair?.placement && SurveyStairs.placementGeometry(stair.placement, stair.width ?? 0,
      SurveyStairs.references(room(), stair.placement.source)).error;
  }

  function render() {
    if (panel.hidden) return;
    const stair = readStair();
    const valid = SurveyStairs.validStair(stair);
    const canAdd = index >= 0 || stairs().length < SurveyStairs.stairLimit;
    updateStep(stair);
    get('measure').hidden = placing;
    get('placement').hidden = !placing;
    get('actions').hidden = placing;
    get('existing-field').hidden = placing || !stairs().length;
    get('delete').hidden = index < 0;
    get('position-label').textContent = placement ? (placement.mode === 'wall'
      ? 'Theo tường · Hở ' + mm(placement.gap)
      : 'Theo hai điểm') + (placement.source === 'survey' ? ' · Đo nối điểm' : ' · Đường bao') : 'Chưa đặt vị trí';
    if (placing) renderPlacement();
    const stats = valid ? SurveyStairs.dimensions(stair) : undefined;
    const placeError = savedPlacementError(stair);
    const complete = stats && stats.rise !== null && stats.run !== null && stats.width !== null && placement && !placeError;
    get('save').disabled = placing || !valid || !canAdd || !dirty;
    get('save').textContent = complete ? 'Lưu cầu thang' : 'Lưu nháp';
    const warning = [];
    if (stats) {
      const count = stair.steps.length;
      const missing = stats.missingRises + stats.missingRuns;
      const labels = [(count * 2 - 1 - missing) + '/' + (count * 2 - 1) + ' kích thước đã đo'];
      if (stats.rise !== null) labels.push('Cao ' + mm(stats.rise));
      if (stats.run !== null) labels.push('Chạy ngang ' + mm(stats.run));
      get('summary').textContent = labels.join(' · ');
      for (const [label, measured, check] of [['Chênh cao', stats.rise, stair.checkRise], ['Chiều chạy', stats.run, stair.checkRun]]) {
        if (measured !== null && check !== null && Math.abs(measured - check) >= 0.005) {
          warning.push(label + ' lệch ' + (measured > check ? '+' : '−') + mm(Math.abs(measured - check)));
        }
      }
    } else get('summary').textContent = 'Mỗi bậc có chiều cao và chiều sâu riêng.';
    const problem = !canAdd ? 'Không gian đã đạt giới hạn ' + SurveyStairs.stairLimit + ' cầu thang.' :
      !stair && get('count').value.trim() ? 'Nhập số cổ bậc từ 2 đến ' + SurveyStairs.stepLimit + '.' :
      stair && !valid ? 'Kiểm tra các kích thước đã nhập. Ô chưa đo có thể để trống.' : placeError || warning.join(' · ');
    message('error', placing ? '' : problem);
    drawSection();
    onChange();
  }

  function existingChoices() {
    setOptions(get('existing'), [['+ Cầu thang mới', ''], ...stairs().map((_, i) => ['Cầu thang ' + (i + 1), i])], index < 0 ? '' : index);
  }

  function load(i) {
    index = i;
    step = 0;
    placing = false;
    dirty = false;
    const saved = stairs()[i];
    placement = saved?.placement ?? null;
    steps = saved?.steps.map(item => ({ rise: String(item.rise ?? ''), run: String(item.run ?? '') })) ?? [];
    get('count').value = saved?.steps.length ?? '';
    get('width').value = saved?.width ?? '';
    get('check-rise').value = saved?.checkRise ?? '';
    get('check-run').value = saved?.checkRun ?? '';
    existingChoices();
    render();
  }

  function close(ask = false) {
    if (panel.hidden) return true;
    if (ask && (dirty || placing) && !window.confirm('Đóng bảng cầu thang và bỏ các thay đổi chưa lưu?')) return false;
    panel.hidden = true;
    get('tool').setAttribute('aria-expanded', 'false');
    placing = false;
    dirty = false;
    onChange();
    return true;
  }

  function currentDraft() {
    if (panel.hidden) return {};
    const place = placing ? readPlacement().place ?? null : placement;
    const stair = readStair(place);
    return { draft: SurveyStairs.validStair(stair) ? stair : undefined, index };
  }

  get('tool').onclick = () => {
    if (!panel.hidden) return close(true);
    if (!beforeOpen()) return;
    panel.hidden = false;
    get('tool').setAttribute('aria-expanded', 'true');
    load(stairs().length ? 0 : -1);
    get(stairs().length ? 'existing' : 'width').focus();
  };
  get('close').onclick = () => { if (close(true)) get('tool').focus(); };
  get('existing').onchange = () => {
    const value = get('existing').value;
    if (dirty && !window.confirm('Chuyển cầu thang và bỏ các thay đổi chưa lưu?')) return existingChoices();
    load(value === '' ? -1 : Number(value));
  };
  get('step').onchange = () => { step = Number(get('step').value); render(); };
  get('next').onclick = () => { step++; render(); get('rise').focus(); };
  for (const field of ['rise', 'run']) get(field).oninput = () => {
    steps[step] ??= blankStep();
    steps[step][field] = get(field).value;
    dirty = true;
    render();
  };
  for (const field of ['width', 'count', 'check-rise', 'check-run']) get(field).oninput = () => {
    dirty = true;
    render();
  };

  get('place').onclick = () => {
    placing = true;
    source.value = placement?.source ?? getSource();
    mode.value = placement?.mode ?? 'wall';
    const stale = savedPlacementError(readStair() ?? { placement });
    const current = stale ? null : placement;
    refreshReferences(current?.edge ?? '', current?.first ?? '', current?.last ?? '');
    updateWallChoices(current?.anchor ?? 'start', current?.direction ?? 'forward');
    get('side').value = current?.side ?? 'left';
    const chosen = selectedWall();
    offset.value = chosen && current ? Number((current.anchor === 'end' ? chosen.length - current.offset : current.offset).toFixed(6)) : '';
    gap.value = current?.gap ?? '0';
    showLayout(source.value, true);
    render();
    source.focus();
  };
  source.onchange = () => {
    refreshReferences('', '', '');
    offset.value = '';
    showLayout(source.value, true);
    render();
  };
  mode.onchange = render;
  wall.onchange = () => { updateWallChoices(); render(); };
  anchor.onchange = () => {
    const entered = SurveyGeometry.parseNumber(offset.value);
    const chosen = selectedWall();
    if (chosen && entered >= 0 && entered <= chosen.length) offset.value = Number((chosen.length - entered).toFixed(6));
    render();
  };
  for (const node of [direction, first, last, get('side')]) node.onchange = render;
  offset.oninput = gap.oninput = render;
  get('place-apply').onclick = () => {
    const { place } = readPlacement();
    if (!place) return;
    placement = place;
    placing = false;
    dirty = true;
    render();
    get('place').focus();
  };
  get('place-cancel').onclick = () => { placing = false; render(); get('place').focus(); };
  function view(plan) {
    showLayout(placing ? source.value : placement?.source ?? getSource(), plan);
    viewport.canvas.scrollIntoView({ block: 'nearest' });
  }
  get('plan').onclick = () => view(true);
  get('3d').onclick = () => view(false);
  get('pick').onclick = () => view(true);
  viewport.canvas.addEventListener('survey-pick', ({ detail: { clientX, clientY } }) => {
    if (!placing || mode.value !== 'wall') return;
    const picked = viewport.findStairWall(source.value, clientX, clientY);
    if (picked === undefined) return;
    wall.value = String(picked);
    updateWallChoices();
    render();
    offset.focus({ preventScroll: true });
  });
  get('form').onsubmit = event => {
    event.preventDefault();
    if (get('save').disabled) return;
    const stair = readStair();
    const saved = room().stairs ??= [];
    const count = stair.steps.length;
    if ((steps.slice(count).some(item => item.rise || item.run) || steps[count - 1]?.run) &&
        !window.confirm('Lưu số cổ bậc mới và bỏ số đo không còn thuộc vế thang?')) return;
    const isDraft = get('save').textContent === 'Lưu nháp';
    if (index < 0) index = saved.length;
    saved[index] = stair;
    load(index);
    onSave();
    toast(isDraft ? 'Đã lưu nháp cầu thang.' : 'Đã lưu cầu thang ' + (index + 1) + '.');
  };
  get('delete').onclick = () => {
    if (!window.confirm('Xóa cầu thang ' + (index + 1) + '?')) return;
    stairs().splice(index, 1);
    load(-1);
    onSave();
    toast('Đã xóa cầu thang.');
  };
  new ResizeObserver(drawSection).observe(canvas);
  const wallSelection = () => placing && mode.value === 'wall' && selectedWall() ? {
    source: source.value, faceStart: selectedWall().start, faceEnd: selectedWall().end
  } : undefined;
  return { close, currentDraft, wallSelection, hasDraft: () => !panel.hidden && (dirty || placing), update: () => {
    if (placing) refreshReferences();
    if (!panel.hidden) render();
    else onChange();
  } };
}
