'use strict';

function createSurveyPointTool({ $, room, viewport, fmt, switchView, toast, persist, onWallsChanged }) {
  const geometry = SurveyGeometry;
  const { pointLimit, validPointCoordinate } = SurveyProject;
  const pointPanel = $('point-panel');
  const pointHeight = $('point-height');
  const pointZero = $('point-zero');
  const pointDistance = $('point-distance');
  const editForm = $('point-edit');
  const editLength = $('point-edit-length');
  const pointAxis = $('point-axis');
  const wallReference = $('point-wall-reference');
  const pointSensor = new SurveyOrientation.Sensor(renderPointPanel, () => pointAxis.value);
  const manualPointReference = { source: 'manual', forward: [1, 0] };
  const pointPresets = pointPanel.querySelectorAll('[data-angle-preset]');
  let pointViewBefore = '3d';
  let pointDirectionMode = 'sensor';
  let pendingPointZero = false;
  let pointReference;
  let heldPointRay;
  let wallPreview;
  let draftPreview;

  function readManualAngle(axis, limit) {
    const magnitude = geometry.parseNumber($('point-manual-' + axis).value);
    if (magnitude >= 0 && magnitude <= limit) return magnitude * Number($('point-manual-' + axis + '-side').value);
    return NaN;
  }

  function lastPathHeading({ points, pointPathStart }) {
    if (pointPathStart === undefined) return 0;
    for (let index = points.length - 1; index > pointPathStart; index--) {
      const [x, y] = points[index];
      const [previousX, previousY] = points[index - 1];
      const dx = x - previousX;
      const dy = y - previousY;
      if (dx || dy) return Math.atan2(dy, dx) * 180 / Math.PI;
    }
    return 0;
  }

  function pointAim() {
    if (pointDirectionMode === 'manual') {
      const yaw = readManualAngle('yaw', 180);
      const pitch = readManualAngle('pitch', 90);
      const ray = Number.isFinite(yaw) && Number.isFinite(pitch)
        ? SurveyOrientation.direction(lastPathHeading(room()) + yaw, pitch)
        : undefined;
      return { source: 'manual', yaw, pitch, ray };
    }
    if (pointDirectionMode === 'sensor') return pointSensor.sample?.axis === pointAxis.value ? pointSensor.sample : undefined;
    const pitch = Number($('point-pitch').value);
    return { source: 'simulation', pitch, ray: SurveyOrientation.direction(Number($('point-yaw').value), pitch) };
  }

  function renderLivePitch(pitch) {
    const arrow = $('point-level-arrow');
    const reading = $('point-live-pitch');
    const live = Number.isFinite(pitch);
    const angle = live ? Math.round(pitch) : 0;
    const text = live ? (angle > 0 ? '+' : '') + fmt(angle, 0) + '°' : '—';
    if (reading.textContent !== text) {
      reading.textContent = text;
      arrow.hidden = !live;
      arrow.style.transform = 'rotate(' + -angle + 'deg)';
    }
  }

  function readPointHeight() {
    return geometry.parseNumber(pointHeight.value) === 0 ? 0 : geometry.parseDistance(pointHeight.value);
  }

  function pointOrigin(points) {
    if (points.length) return points.at(-1);
    const height = readPointHeight();
    return Number.isFinite(height) ? [0, 0, height] : undefined;
  }

  function renderPreviewLegend() {
    let legend = 'Điểm đo · Cao độ Z · mm';
    let label = 'Mũi ngắm và các điểm đo trong không gian';
    if (!viewport.pointPlan && wallPreview.meshes.length) {
      legend = 'Cao tường ' + fmt(wallPreview.height) + ' mm · Dày tường ' + fmt(wallPreview.thickness) + ' mm';
      label = 'Tường và đường đo 3D. ' + legend;
    } else if (!viewport.pointPlan && wallPreview.needsDimensions) {
      legend = 'Nhập chiều cao thông thủy và độ dày tường để xem tường 3D.';
    }
    legend += ' · Mốc đo: ' + geometry.pointWallReferenceLabels[geometry.pointWallReference(room())];
    const selectedIndex = viewport.pointSelection;
    const selected = geometry.pointLeg(room(), selectedIndex);
    if (selected) {
      const { length, vector } = selected;
      legend += ' · Đoạn ' + (selectedIndex + 1) + '–' + (selectedIndex + 2) + ' · Dài ' + fmt(length) + ' mm · Chênh cao ' +
        fmt(vector[2]) + ' mm';
    }
    if (draftPreview) legend += ' · Ô cửa xem trước';
    if (wallPreview.issues.size) legend += ' · ' + wallPreview.issues.size + ' ô cửa cần kiểm tra';
    $('view-legend').textContent = legend;
    $('viewport').setAttribute('aria-label', label);
  }

  function refreshWalls() {
    wallPreview = geometry.buildPointWalls(room());
    if (!geometry.pointLeg(room(), viewport.pointSelection)) clearSegmentEditor();
    draftPreview = undefined;
    renderPointPanel();
    onWallsChanged(wallPreview);
    renderPreviewLegend();
  }

  function selectSegment(index) {
    const leg = geometry.pointLeg(room(), index);
    if (!leg) return;
    const changed = viewport.pointSelection !== index;
    viewport.pointSelection = index;
    editForm.hidden = false;
    if (changed) {
      editLength.value = String(Number(leg.length.toFixed(2)));
      showEditError('');
      $('point-edit-title').textContent = 'Sửa đoạn ' + (index + 1) + '–' + (index + 2);
      $('point-edit-note').textContent = index < room().points.length - 2 ?
        'Các đoạn phía sau dịch theo điểm cuối mới và giữ nguyên số đo.' : 'Chiều dài tính dọc theo đoạn đo.';
      pendingPointZero = false;
    }
    renderPreviewLegend();
    renderPointPanel();
    editForm.scrollIntoView({ block: 'nearest' });
  }

  function showEditError(message) {
    const status = $('point-edit-status');
    status.textContent = message;
    status.hidden = !message;
    if (message) editLength.setAttribute('aria-invalid', 'true');
    else editLength.removeAttribute('aria-invalid');
  }

  function clearSegmentEditor() {
    if (editForm.hidden) return;
    editForm.hidden = true;
    viewport.pointSelection = undefined;
    showEditError('');
  }

  function closeSegmentEditor() {
    if (editForm.hidden) return;
    clearSegmentEditor();
    renderPreviewLegend();
    renderPointPanel();
  }

  editLength.oninput = () => showEditError('');
  $('point-edit-close').onclick = () => {
    closeSegmentEditor();
    $(pointReference ? 'point-measure' : 'point-calibration').scrollIntoView({ block: 'nearest' });
  };
  editForm.onsubmit = event => {
    event.preventDefault();
    if (editForm.hidden) return;
    const active = room();
    const index = viewport.pointSelection;
    const length = geometry.parseDistance(editLength.value);
    const leg = geometry.pointLeg(active, index);
    if (leg && Math.abs(length - leg.length) < 0.005) return toast('Chiều dài đoạn đã được ghi.');
    const resized = geometry.resizePointLeg(active, index, length);
    if (resized.error) return showEditError(resized.error);
    const stairs = SurveyStairs.moveSurveyStairs(active, resized.changes.points, index);
    if (stairs.error) return showEditError(stairs.error);
    Object.assign(active, resized.changes, stairs.changes);
    heldPointRay = undefined;
    pointDistance.value = '';
    resetManualAngles();
    const saved = persist();
    editLength.value = String(Number(geometry.pointLeg(active, index).length.toFixed(2)));
    refreshWalls();
    if (saved) toast('Đã cập nhật đoạn ' + (index + 1) + '–' + (index + 2) + '.');
  };

  function setOpeningDraft(opening, index) {
    if (pointPanel.hidden || !opening && !draftPreview) return;
    draftPreview = undefined;
    if (opening) {
      const active = room();
      const openings = [...(active.pointOpenings ?? [])];
      const saved = openings[index];
      const unchanged = saved && geometry.openingOnSegment(saved, { index: opening.wall, start: opening.start, end: opening.end }) &&
        ['offset', 'sill', 'width', 'height'].every(key => Math.abs(saved[key] - opening[key]) < 0.00001);
      if (!unchanged) {
        if (index === -1) openings.push(opening);
        else openings[index] = opening;
        draftPreview = geometry.buildPointWalls({ ...active, pointOpenings: openings });
      }
    }
    renderPreviewLegend();
    renderPointPanel();
  }

  function renderPointPanel() {
    if (pointPanel.hidden) return;
    const { points = [], pointStation: station, pointPathStart } = room();
    const manual = pointDirectionMode === 'manual';
    const simulation = pointDirectionMode === 'simulation';
    const aim = pointAim();
    if (!heldPointRay && pointReference && aim?.ray && pointReference.source !== aim.source) resetPointAim();
    const stable = simulation || pointSensor.stable;
    const pitch = aim?.pitch;
    const origin = pointOrigin(points);
    if (pendingPointZero && (!origin || (!manual && !pointSensor.waiting && !aim?.ray))) pendingPointZero = false;
    if (pendingPointZero && !document.hidden && (manual || (aim?.ray && stable && Math.abs(pitch) <= 15))) {
      if (manual) {
        pointReference = manualPointReference;
      } else {
        const [x, y] = aim.ray;
        const horizontal = Math.hypot(x, y);
        pointReference = { source: aim.source, forward: [x / horizontal, y / horizontal] };
      }
      pendingPointZero = false;
      viewport.fit();
      toast('Đã đặt mốc 0°.');
    }
    renderLivePitch(pitch);
    const liveRay = aim?.ray && pointReference?.source === aim.source && SurveyOrientation.aimInRoom(aim.ray, pointReference.forward);
    const ray = heldPointRay ?? liveRay;
    const full = points.length >= pointLimit;
    const readyToMeasure = manual ? !!liveRay : !!heldPointRay;
    const editing = !editForm.hidden;
    const canSave = !editing && readyToMeasure && !full && Number.isFinite(geometry.parseDistance(pointDistance.value));
    const disableSensor = station?.simulated === true || !!heldPointRay ||
      (pointDirectionMode === 'sensor' && (pointSensor.waiting || !!aim?.ray));
    $('point-sensor').disabled = disableSensor;
    $('point-manual').setAttribute('aria-pressed', String(manual));
    $('point-axis-field').hidden = manual;
    pointAxis.disabled = !!heldPointRay;
    $('point-simulate').disabled = station ? !station.simulated : points.length > 0;
    $('point-simulate').setAttribute('aria-pressed', String(simulation));
    $('point-simulator').hidden = !simulation;
    $('point-level').hidden = manual;
    $('point-live-aim').hidden = manual;
    $('point-manual-inputs').hidden = !manual;
    if (manual) {
      for (const preset of pointPresets) {
        const angle = aim[preset.dataset.anglePreset];
        preset.setAttribute('aria-pressed', String(angle === Number(preset.dataset.angle)));
      }
    }
    $('point-calibration').hidden = editing || !!pointReference;
    $('point-measure').hidden = editing || !pointReference;
    $('point-height-field').hidden = points.length > 0;
    pointZero.disabled = !origin;
    const zeroLabel = pendingPointZero ? 'Hủy đặt mốc' : 'Đặt mốc 0°';
    if (pointZero.textContent !== zeroLabel) pointZero.textContent = zeroLabel;
    $('point-hold').disabled = !heldPointRay && (!liveRay || !stable || full);
    $('point-hold').textContent = heldPointRay ? 'Ngắm lại' : 'Giữ hướng';
    pointDistance.disabled = (!manual && !heldPointRay) || full;
    $('point-save').disabled = !canSave;
    const segments = pointPathStart === undefined ? 0 : points.length - 1 - pointPathStart;
    $('point-undo').hidden = editing || segments === 0;
    const from = segments + 1;
    const nextLeg = 'Đo từ điểm ' + from + ' đến điểm ' + (from + 1);
    if ($('point-leg').textContent !== nextLeg) $('point-leg').textContent = nextLeg;
    const last = points.at(-1);
    const count = fmt(segments, 0) + ' đoạn' + (station?.simulated ? ' mô phỏng' : '') +
      (last ? ' · Z hiện tại ' + fmt(last[2], 1) + ' mm' : '') +
      (segments ? ' · Chênh cao ' + fmt(last[2] - points.at(-2)[2], 1) + ' mm' : '');
    if ($('point-count').textContent !== count) $('point-count').textContent = count;
    const angles = ray && SurveyOrientation.aimAngles(ray);
    const heading = angles && angles.yaw !== null ? fmt(Math.abs(angles.yaw) < 0.05 ? 0 : angles.yaw, 1) + '°' : '—';
    const angleText = 'Xoay ' + heading + (heldPointRay ? ' · Đã giữ ' + fmt(angles.pitch, 1) + '°' : '');
    if ($('point-angles').textContent !== angleText) $('point-angles').textContent = angleText;
    let status;
    const usingTop = pointAxis.value === 'top';
    const alignAim = usingTop ? 'Giữ iPhone nằm ngang, màn hình hướng lên.' : 'Cầm iPhone đứng, hướng camera sau nhìn ngang.';
    if (editing) status = 'Đang sửa chiều dài đoạn đã chọn.';
    else if (heldPointRay) status = 'Nhập chiều dài đoạn vừa ngắm.';
    else if (manual && !pointReference) status = origin ?
      'Chọn hướng thẳng làm 0° cho đường đo rồi bấm Đặt mốc 0°.' : 'Nhập cao độ điểm đầu.';
    else if (manual && !aim.ray) status = 'Nhập góc rẽ từ 0° đến 180° và góc ngẩng/cúi từ 0° đến 90°.';
    else if (manual && !full) status = segments ?
      'Trái/phải tính từ hướng đi gần nhất trên mặt bằng. Nhập chiều dài rồi bấm Ghi đoạn.' :
      'Đoạn đầu tính từ mốc 0°. Chọn góc, nhập chiều dài rồi bấm Ghi đoạn.';
    else if (pendingPointZero && aim?.ray) status = simulation ?
      'Đưa thanh ngẩng/cúi về gần 0° để chốt mốc.' : alignAim + ' Mốc sẽ được chốt khi hướng ngắm ổn định.';
    else if (!aim && pointSensor.waiting) status = pointSensor.status;
    else if (!aim && pointSensor.status) status = pointSensor.status + ' Mở trang trực tiếp trong Safari rồi thử lại.';
    else if (aim && !aim.ray) status = 'Đã nhận góc ngẩng/cúi. Chưa có hướng xoay để ghi điểm. Thử bật lại cảm biến trong Safari.';
    else if (!pointReference) {
      status = !origin ? 'Nhập cao độ điểm bắt đầu. Nhập 0 nếu lấy điểm này làm mốc cao độ.' :
        simulation ? 'Đưa thanh ngẩng/cúi về 0° rồi bấm Đặt mốc 0°.' :
        last ? 'Đặt máy tại điểm đã ghi cuối cùng, ngắm song song với hướng 0° ban đầu rồi đặt lại mốc.' :
        alignAim + ' Tại điểm đầu tiên, chọn hướng 0° cho cả đường đo.';
    } else if (full) status = 'Không gian đã đạt giới hạn ' + fmt(pointLimit, 0) + ' điểm.';
    else if (simulation) status = 'Chọn hướng đoạn tiếp theo rồi bấm Giữ hướng.';
    else status = (last ? 'Chuyển thước tới điểm vừa ghi. ' : 'Đặt thước tại điểm xuất phát. ') +
      (usingTop ? 'Chĩa đầu iPhone theo tia laser rồi bấm Giữ hướng.' : 'Hướng camera sau theo tia laser rồi bấm Giữ hướng.');
    if ($('point-status').textContent !== status) $('point-status').textContent = status;
    viewport.setPointSurvey(points, origin, editing ? undefined : ray, pointPathStart, draftPreview ?? wallPreview);
  }

  function resetPointAim() {
    pendingPointZero = false;
    pointReference = undefined;
    heldPointRay = undefined;
    pointDistance.value = '';
  }

  function resetManualAngles() {
    for (const axis of ['yaw', 'pitch']) {
      $('point-manual-' + axis).value = '0';
      $('point-manual-' + axis + '-side').value = '1';
    }
  }

  function closePointPanel() {
    if (pointPanel.hidden) return;
    pointPanel.hidden = true;
    $('point-tool').setAttribute('aria-expanded', 'false');
    pointSensor.stop();
    resetPointAim();
    wallPreview = undefined;
    draftPreview = undefined;
    clearSegmentEditor();
    viewport.setPointSurvey();
    switchView(pointViewBefore);
  }

  function openPointPanel() {
    if (!pointPanel.hidden) return;
    pointViewBefore = viewport.mode;
    const station = room().pointStation;
    wallReference.value = geometry.pointWallReference(room());
    pointDirectionMode = station?.manual ? 'manual' : station?.simulated ? 'simulation' : 'sensor';
    if (pointDirectionMode === 'manual' && room().points?.length) pointReference = manualPointReference;
    pointAxis.value = station?.aimAxis ?? (station && !station.simulated ? 'camera' : 'top');
    pointHeight.value = station?.height ?? '0';
    $('point-yaw').value = 0;
    $('point-pitch').value = 0;
    resetManualAngles();
    pointPanel.hidden = false;
    $('point-tool').setAttribute('aria-expanded', 'true');
    switchView('points');
  }
  $('point-tool').onclick = () => pointPanel.hidden ? openPointPanel() : closePointPanel();

  wallReference.onchange = () => {
    const active = room();
    if (geometry.pointSegments(active).length && !window.confirm('Cập nhật mốc đo cho các tường đã ghi và vị trí thang gắn theo tường?')) {
      wallReference.value = geometry.pointWallReference(active);
      return;
    }
    active.pointWallReference = wallReference.value;
    persist();
    refreshWalls();
  };

  $('point-sensor').onclick = () => {
    pointDirectionMode = 'sensor';
    resetPointAim();
    pointSensor.start();
  };
  $('point-simulate').onclick = () => {
    const nextMode = pointDirectionMode === 'simulation' ? 'sensor' : 'simulation';
    if (nextMode === 'sensor' && room().pointStation?.simulated) return;
    pointSensor.stop();
    pointDirectionMode = nextMode;
    resetPointAim();
    renderPointPanel();
  };
  $('point-manual').onclick = () => {
    if (pointDirectionMode === 'manual') return;
    const hasZero = !!pointReference || !!room().points?.length;
    pointSensor.stop();
    pointDirectionMode = 'manual';
    resetPointAim();
    if (hasZero) pointReference = manualPointReference;
    renderPointPanel();
  };
  for (const axis of ['yaw', 'pitch']) {
    $('point-manual-' + axis).oninput = renderPointPanel;
    $('point-manual-' + axis + '-side').onchange = renderPointPanel;
  }
  for (const preset of pointPresets) {
    preset.onclick = () => {
      const { anglePreset, angle } = preset.dataset;
      $('point-manual-' + anglePreset).value = String(Math.abs(Number(angle)));
      $('point-manual-' + anglePreset + '-side').value = Number(angle) < 0 ? '-1' : '1';
      renderPointPanel();
    };
  }
  pointAxis.onchange = () => {
    resetPointAim();
    renderPointPanel();
  };
  for (const control of [pointDistance, $('point-yaw'), $('point-pitch')]) control.oninput = renderPointPanel;
  pointHeight.oninput = () => {
    pendingPointZero = false;
    renderPointPanel();
  };

  pointZero.onclick = () => {
    pendingPointZero = !pendingPointZero;
    if (pendingPointZero && pointDirectionMode === 'sensor' && !pointAim()?.ray && !pointSensor.waiting) pointSensor.start();
    else renderPointPanel();
  };

  $('point-hold').onclick = () => {
    if ($('point-hold').disabled) return;
    heldPointRay = heldPointRay ? undefined : SurveyOrientation.aimInRoom(pointAim().ray, pointReference.forward);
    pointDistance.value = '';
    renderPointPanel();
  };

  $('point-form').onsubmit = event => {
    event.preventDefault();
    if (!editForm.hidden || $('point-save').disabled) return;
    const active = room();
    const distance = geometry.parseDistance(pointDistance.value);
    const points = active.points ?? [];
    const origin = pointOrigin(points);
    const manual = pointDirectionMode === 'manual';
    const ray = manual ? pointAim().ray : heldPointRay;
    const point = ray.map((axis, index) => Math.round((origin[index] + axis * distance) * 100) / 100);
    if (!point.every(validPointCoordinate)) return toast('Điểm vượt phạm vi tọa độ có thể lưu.');
    active.pointStation ??= { height: points.length ? 0 : origin[2], simulated: pointDirectionMode === 'simulation' };
    active.pointStation.manual = manual;
    active.pointStation.aimAxis = pointAxis.value;
    if (!points.length) points.push(origin);
    active.pointWallReference ??= geometry.pointWallReference(active);
    active.pointPathStart ??= points.length - 1;
    points.push(point);
    active.points = points;
    heldPointRay = undefined;
    pointDistance.value = '';
    resetManualAngles();
    persist();
    refreshWalls();
  };

  $('point-undo').onclick = () => {
    const active = room();
    if (active.pointPathStart === undefined || active.points.length <= active.pointPathStart + 1) return;
    active.points.pop();
    heldPointRay = undefined;
    pointDistance.value = '';
    resetManualAngles();
    persist();
    refreshWalls();
  };

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || pointPanel.hidden || pointDirectionMode !== 'sensor' || pointSensor.requestingPermission) return;
    pointSensor.stop();
    if (!heldPointRay) resetPointAim();
    renderPointPanel();
  });

  return { open: openPointPanel, close: closePointPanel, refreshWalls, renderPreviewLegend, setOpeningDraft, selectSegment, closeSegmentEditor };
}
