'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const geometry = SurveyGeometry;
  const viewport = new SurveyViewport($('viewport'));
  const fmt = (value, digits = 2) => value.toLocaleString('vi-VN', { maximumFractionDigits: digits });
  const fieldNames = { length: 'Chiều dài', width: 'Chiều rộng', height: 'Chiều cao thông thủy', wall: 'Dày tường', slab: 'Dày sàn' };
  const fieldPlaceholders = { length: '4200', width: '3400', height: '2800', wall: '150', slab: '100', tolerance: '20' };
  const { newRoom, roomLimit, edgeLimit } = SurveyProject;
  const { project: initialProject, loadFailed } = SurveyProject.load();
  let project = initialProject;
  let model;
  let profile;
  let messageTimer;
  const room = () => project.rooms.find(candidate => candidate.id === project.active);

  if (loadFailed) $('save-status').textContent = 'Không đọc được bản lưu';

  function escapeHtml(value) {
    return String(value).replace(/[<>&"']/g, character =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[character]);
  }

  function persist() {
    try {
      SurveyProject.save(project);
      $('save-status').textContent = 'Đã lưu trên máy này';
    } catch {
      $('save-status').textContent = 'Chưa lưu · Hãy tạo bản dự phòng';
    }
  }

  function toast(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => { $('toast').hidden = true; }, 4300);
  }

  function renderRooms() {
    const list = $('room-list');
    list.replaceChildren();
    $('room-count').textContent = project.rooms.length;
    $('add-room').disabled = project.rooms.length >= roomLimit;
    for (const entry of project.rooms) {
      const button = document.createElement('button');
      button.className = 'room-entry';
      button.type = 'button';
      button.dataset.room = entry.id;
      button.setAttribute('aria-current', String(entry.id === project.active));
      const glyph = document.createElement('span');
      glyph.className = 'room-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = entry.shape === 'rectangle' ? '□' : '◩';
      const copy = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = entry.name.trim() || 'Không gian';
      const shape = document.createElement('small');
      shape.textContent = entry.shape === 'rectangle' ? 'Hình chữ nhật' : 'Đường bao nhiều cạnh';
      copy.append(name, shape);
      button.append(glyph, copy);
      list.append(button);
    }
  }

  function renderModel() {
    const active = room();
    const name = active.name.trim() || 'Không gian';
    $('room-title').textContent = name;
    $('room-breadcrumb').textContent = name;
    $('demo-label').hidden = !active.demo;
    profile = geometry.outline(active);
    model = geometry.build(active, profile);
    const valid = !model.error;
    const viewingPoints = viewport.mode === 'points';
    $('model-error').hidden = valid || viewingPoints;
    $('model-error').textContent = model.error ?? '';
    updateExport();
    $('area').textContent = valid ? fmt(model.area / 1000000) + ' m²' : '—';
    $('perimeter').textContent = valid ? fmt(model.perimeter / 1000, 3) + ' m' : '—';
    const height = geometry.parseDistance(active.height);
    $('height-stat').textContent = Number.isFinite(height) ? fmt(height / 1000, 3) + ' m' : '—';
    if (viewingPoints) {
      pointTool.refreshWalls();
    } else {
      stairTool.update();
      $('view-legend').textContent = profile.gap === undefined ? 'Kích thước thông thủy · Đơn vị mm' :
        'Sai số khép kín ' + fmt(profile.gap, 2) + ' mm · Dung sai ' + active.tolerance + ' mm';
      $('viewport').setAttribute('aria-label', valid
        ? 'Bản xem trước ' + name + ', diện tích ' + $('area').textContent + ', cao ' + $('height-stat').textContent
        : 'Bản xem trước ' + name + '. ' + model.error);
    }
    $('footer-status').textContent = active.demo ? 'Thêm không gian để nhập số đo công trình của bạn.' :
      (valid ? 'Mô hình sẵn sàng xuất' : 'Hoàn tất số đo để xuất mô hình');
    viewport.update(model, profile);
  }

  function field(key, label = fieldNames[key]) {
    return '<label>' + label + '<input data-field="' + key + '" maxlength="32" inputmode="decimal" value="' +
      escapeHtml(room()[key]) + '" placeholder="' + fieldPlaceholders[key] + '"></label>';
  }

  function edgeRow(edge, index) {
    const label = 'Cạnh ' + (index + 1);
    return '<div class="edge-row"><span>' + (index + 1) + '</span><input aria-label="' + label + ' độ dài" data-edge="' +
      index + '" data-part="length" maxlength="32" inputmode="decimal" placeholder="mm" value="' + escapeHtml(edge.length) +
      '"><input aria-label="' + label + ' hướng" data-edge="' + index + '" data-part="heading" maxlength="32" inputmode="decimal" ' +
      (index === 0 ? 'readonly value="0"' : 'placeholder="°" value="' + escapeHtml(edge.heading) + '"') +
      '><button type="button" class="icon-button" data-remove-edge="' + index + '" aria-label="Xóa ' + label.toLowerCase() +
      '"' + (room().edges.length === 3 ? ' disabled' : '') + '>×</button></div>';
  }

  function renderEditor() {
    const active = room();
    const rectangle = active.shape === 'rectangle';
    const dimensions = rectangle
      ? '<div class="field-grid measure-row">' + field('length') + field('width') + '</div>'
      : '<p class="field-note">Đi dọc chu vi, ghi cả cạnh cuối về điểm đầu. Lấy cạnh đầu là 0°, góc dương ngược chiều kim đồng hồ.</p>' +
        '<div class="edge-labels" aria-hidden="true"><span></span><span>Độ dài (mm)</span><span>Hướng (°)</span></div>' +
        active.edges.map(edgeRow).join('') +
        '<div class="edge-tools"><button class="button" id="add-edge"' + (active.edges.length >= edgeLimit ? ' disabled' : '') + '>+ Thêm cạnh</button>' +
        field('tolerance', 'Dung sai (mm)') + '</div>';
    $('measure-content').innerHTML =
      '<label>Tên không gian<input data-field="name" maxlength="80" value="' + escapeHtml(active.name) + '"></label>' +
      '<label class="measure-row">Kiểu mặt bằng<select id="shape" data-field="shape"><option value="rectangle">Hình chữ nhật</option>' +
      '<option value="polygon">Đường bao nhiều cạnh</option></select></label>' +
      dimensions + '<div class="measure-row">' + field('height') + '</div><h3>Tường và sàn</h3>' +
      '<div class="field-grid">' + field('wall') + field('slab') + '</div>' +
      '<p class="field-note">Tường dựng ra ngoài đường bao trong phòng.</p>' +
      '<div class="measure-foot"><button class="text-button danger" id="delete-room">Xóa không gian</button></div>';
    $('shape').value = active.shape;
    measurementTool.populateTargets();
  }

  function renderAll() {
    $('project-name').value = project.name;
    renderRooms();
    renderEditor();
    renderModel();
  }

  function refreshMeasurements() {
    renderEditor();
    renderModel();
    persist();
  }

  function replaceProject(loaded) {
    stairTool.close();
    pointTool.close();
    project = loaded;
    measurementTool.resetTarget();
    renderAll();
    persist();
  }

  function selectRoom(roomId) {
    stairTool.close();
    pointTool.close();
    project.active = roomId;
    measurementTool.resetTarget();
    renderRooms();
    renderEditor();
    renderModel();
    persist();
  }

  $('project-name').addEventListener('input', event => {
    project.name = event.target.value;
    persist();
  });

  $('room-list').addEventListener('click', event => {
    const entry = event.target.closest('[data-room]');
    if (!entry || entry.dataset.room === project.active || !stairTool.close(true)) return;
    selectRoom(entry.dataset.room);
    $('room-list').querySelector('[aria-current=true]')?.focus();
  });

  $('add-room').addEventListener('click', () => {
    if (project.rooms.length >= roomLimit || !stairTool.close(true)) return;
    let number = project.rooms.length + 1;
    while (project.rooms.some(entry => entry.name === 'Không gian ' + number)) number++;
    const entry = newRoom('Không gian ' + number);
    project.rooms.push(entry);
    selectRoom(entry.id);
    const name = $('measure-content').querySelector('[data-field=name]');
    name.focus();
    name.select();
  });

  $('measure-content').addEventListener('focusin', event => {
    const { field, edge, part } = event.target.dataset;
    if (field && Object.hasOwn(fieldNames, field)) measurementTool.rememberTarget(field);
    if (part === 'length') measurementTool.rememberTarget('edge:' + edge);
  });

  $('measure-content').addEventListener('input', event => {
    const { field, edge, part } = event.target.dataset;
    if (part) room().edges[Number(edge)][part] = event.target.value;
    else if (field) room()[field] = event.target.value;
    else return;
    if (field === 'shape') {
      measurementTool.resetTarget();
      renderEditor();
      $('shape').focus();
    }
    if (field === 'shape' || field === 'name') renderRooms();
    renderModel();
    persist();
  });

  $('measure-content').addEventListener('click', event => {
    const active = room();
    const control = event.target.closest('button');
    if (!control) return;
    if (control.id === 'delete-room') {
      if (!window.confirm('Xóa “' + (active.name.trim() || 'Không gian') + '” cùng các số đo?')) return;
      stairTool.close();
      pointTool.close();
      const index = project.rooms.indexOf(active);
      project.rooms.splice(index, 1);
      if (!project.rooms.length) project.rooms.push(newRoom('Không gian 1'));
      selectRoom(project.rooms[Math.min(index, project.rooms.length - 1)].id);
      $('add-room').focus();
      return;
    }
    const adding = control.id === 'add-edge';
    const removing = control.dataset.removeEdge !== undefined;
    if (!adding && !removing) return;
    if (adding && active.edges.length < edgeLimit) active.edges.push({ length: '', heading: '' });
    if (removing && active.edges.length > 3) {
      SurveyProject.removeEdge(active, Number(control.dataset.removeEdge));
    }
    measurementTool.resetTarget();
    refreshMeasurements();
    const focusIndex = adding ? active.edges.length - 1 : Math.min(Number(control.dataset.removeEdge), active.edges.length - 1);
    $('measure-content').querySelector('[data-edge="' + focusIndex + '"][data-part="length"]')?.focus();
  });

  function renderViewControls() {
    const { mode, pointPlan, topDown } = viewport;
    const points = mode === 'points';
    $('view-plan').setAttribute('aria-pressed', String(topDown));
    $('view-3d').setAttribute('aria-pressed', String(!topDown));
    $('cut-control').hidden = mode !== '3d';
    $('room-stats').hidden = points;
    $('view-hint').textContent = topDown ? 'Hình chiếu bằng · mm' : 'Kéo để xoay · Cuộn để thu phóng';
    const toggle = $('point-view-toggle');
    toggle.hidden = !points;
    toggle.textContent = pointPlan ? 'Góc 3D' : 'Nhìn từ trên';
  }

  function switchView(mode) {
    if (mode !== 'points') windowTool.close();
    viewport.setMode(mode);
    renderViewControls();
    renderModel();
  }

  function switchPointView(plan) {
    viewport.setPointPlan(plan);
    renderViewControls();
    pointTool.renderPreviewLegend();
  }

  $('view-plan').onclick = () => {
    if (viewport.mode === 'points') return switchPointView(true);
    switchView('plan');
  };
  $('view-3d').onclick = () => {
    if (viewport.mode === 'points') return switchPointView(false);
    switchView('3d');
  };
  $('point-view-toggle').onclick = () => switchPointView(!viewport.pointPlan);
  $('zoom-in').onclick = () => viewport.zoomBy(1.2);
  $('zoom-out').onclick = () => viewport.zoomBy(1 / 1.2);
  $('fit').onclick = () => viewport.fit();
  $('cut-walls').addEventListener('change', event => {
    viewport.cut = event.target.checked;
    viewport.draw();
  });

  document.querySelectorAll('[data-close]').forEach(button => { button.onclick = () => button.closest('dialog').close(); });
  $('help').onclick = () => $('help-dialog').showModal();

  function updateExport(segments = geometry.pointSegments(room())) {
    $('export').disabled = !!model.error && !segments.length && !room().pointOpenings?.length;
  }

  const measurementTool = createSurveyMeasurementTool({ $, room, fieldNames, fmt, refreshMeasurements });
  const windowTool = createSurveyWindowTool({ $, room, viewport, fmt, switchPointView, toast,
    beforeOpen: () => stairTool.close(true),
    onDraft: (opening, index) => pointTool.setOpeningDraft(opening, index),
    onSave: () => {
      persist();
      pointTool.refreshWalls();
    }
  });
  const pointTool = createSurveyPointTool({ $, room, viewport, fmt, switchView, toast, persist,
    onWallsChanged: preview => {
      windowTool.update(preview);
      stairTool.update();
      updateExport(preview.segments);
    }
  });
  function refreshStairs() {
    const { draft, index } = stairTool.currentDraft();
    const wall = stairTool.wallSelection();
    const active = room();
    const layouts = ['outline', 'survey'].map(source => {
      const layout = SurveyStairs.layout(active, source, profile, draft, index);
      if (!layout.highlight && wall?.source === source) layout.highlight = wall;
      return layout;
    });
    viewport.setStairs(...layouts);
  }

  const stairTool = createSurveyStairTool({ $, room, viewport, fmt, toast,
    getSource: () => viewport.mode === 'points' ? 'survey' : 'outline',
    showLayout: (source, plan) => {
      if (source === 'survey') {
        pointTool.open();
        switchPointView(plan);
      } else {
        pointTool.close();
        switchView(plan ? 'plan' : '3d');
      }
    },
    beforeOpen: () => {
      if (pointTool.hasOpeningDraft() && !window.confirm('Đóng bảng ô cửa và bỏ vị trí đang xem trước?')) return false;
      windowTool.close();
      return true;
    },
    onChange: refreshStairs,
    onSave: persist
  });
  renderAll();
  setupSurveyFiles({ $, room, getProject: () => project, replaceProject, getModel: () => model,
    isPointView: () => viewport.mode === 'points', hasOpeningDraft: pointTool.hasOpeningDraft,
    hasStairDraft: stairTool.hasDraft, toast });
})();
