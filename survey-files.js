'use strict';

function setupSurveyFiles({ $, room, getProject, replaceProject, getModel, isPointView, hasStairDraft, toast }) {
  const geometry = SurveyGeometry;
  const localExporter = location.protocol === 'http:' && location.hostname === '127.0.0.1';
  const supportsPrivateExporter = location.origin === 'https://dinhhoo1230-alt.github.io';
  const skpSettingsKey = 'do-hien-trang-skp-address';
  let nativeExportAvailable = false;
  let nativeWallReference = false;
  let exporterOrigin = '';
  let exporting = false;
  let selectedModel;
  const source = $('export-source');

  function download(content, filename, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function fileName(value, fallback) {
    return value.trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, '-').replace(/[. ]+$/, '').slice(0, 80) || fallback;
  }

  function exportStatus(message) {
    const needsUpdatedExporter = nativeExportAvailable && !nativeWallReference && source.value === 'points' &&
      geometry.pointWallReference(room()) !== 'center';
    $('download-skp').disabled = !nativeExportAvailable || needsUpdatedExporter || exporting || !!selectedModel?.error;
    $('download-dae').disabled = !!selectedModel?.error;
    $('export-status').textContent = selectedModel?.error ?? (needsUpdatedExporter ?
      'Cập nhật bộ xuất trên Windows để xuất SKP theo mặt trong tường. Bạn có thể tải DAE ngay.' : message) ??
      (exporting ? 'Đang tạo tệp SketchUp…' : nativeExportAvailable ?
      'Tải tệp SKP để mở trực tiếp trong SketchUp.' : supportsPrivateExporter ?
      'Kết nối bộ xuất trên Windows để tải SKP. Bạn cũng có thể tải DAE để nhập vào SketchUp.' :
      'Tải DAE rồi dùng File → Import trong SketchUp. Để xuất SKP, chuyển bản dự phòng JSON sang ứng dụng Windows.');
  }

  function renderExportList(listId, sectionId, items) {
    $(sectionId).hidden = !items.length;
    $(listId).replaceChildren(...items.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
  }

  function selectExportModel() {
    const active = room();
    const pointModel = source.value === 'points';
    const modelSource = pointModel ? 'survey' : 'outline';
    selectedModel = hasStairDraft() ? { error: 'Lưu hoặc đóng bảng cầu thang đang chỉnh sửa trước khi xuất.' } :
      SurveyStairs.exportModel(active, modelSource);
    $('export-room').textContent = (active.name.trim() || 'Không gian') + (pointModel ? ' · Đo nối điểm' : ' · Đường bao phòng');
    $('export-reference').textContent = 'Đơn vị mm · Mốc tường: ' + (pointModel ?
      geometry.pointWallReferenceLabels[geometry.pointWallReference(active)] : 'Mặt trong');
    const included = [];
    const omitted = [];
    if (selectedModel.meshes) {
      const walls = selectedModel.meshes.filter(mesh => mesh.kind === 'wall').length;
      if (!pointModel) included.push('Sàn theo đường bao phòng');
      if (walls) included.push(walls + (pointModel ? ' đoạn tường đo nối điểm' : ' tường toàn chiều cao'));
      for (const [index, opening] of (active.pointOpenings ?? []).entries()) {
        if (pointModel) included.push('Ô cửa ' + (index + 1) + ' · Điểm ' + (opening.wall + 1) + '–' + (opening.wall + 2));
        else omitted.push('Ô cửa ' + (index + 1) + ' · Thuộc mô hình đo nối điểm');
      }
      if (pointModel && !getModel().error) omitted.push('Sàn · Thuộc mô hình đường bao phòng');
      if (!pointModel && geometry.pointSegments(active).length) omitted.push('Các đoạn tường · Thuộc mô hình đo nối điểm');
      for (const mesh of selectedModel.meshes) {
        if (mesh.kind === 'stair') included.push(mesh.name);
      }
      for (const [index, stair] of (active.stairs ?? []).entries()) {
        const name = 'Cầu thang ' + (index + 1);
        const { width, rise, run } = SurveyStairs.dimensions(stair);
        if (!stair.placement || width === null || rise === null || run === null) {
          omitted.push(name + ' · Còn thiếu số đo hoặc vị trí');
        } else if (stair.placement.source !== modelSource) {
          omitted.push(name + ' · Thuộc mô hình ' + (pointModel ? 'đường bao phòng' : 'đo nối điểm'));
        }
      }
    }
    for (const draft of active.openingDrafts ?? []) {
      omitted.push(draft.index === -1 ? 'Ô cửa mới · Bản nháp' : 'Thay đổi ô cửa ' + (draft.index + 1) + ' · Bản nháp');
    }
    renderExportList('export-parts', 'export-included', included);
    renderExportList('export-omissions', 'export-excluded', omitted);
    exportStatus();
  }

  function exportName() {
    return fileName(room().name, 'khong-gian') + (source.value === 'points' ? '-tuong-do' : '');
  }

  async function connectPrivateExporter() {
    if (!supportsPrivateExporter || exporting || $('skp-connect').disabled) return;
    nativeExportAvailable = false;
    exporterOrigin = '';
    const address = $('skp-address').value.trim();
    if (!address) {
      try { localStorage.removeItem(skpSettingsKey); } catch {}
      exportStatus();
      return;
    }
    let endpoint;
    try {
      endpoint = new URL(address);
      if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.ts.net') || endpoint.username || endpoint.password ||
          endpoint.pathname !== '/' || endpoint.search || endpoint.hash) throw new Error('Invalid address');
    } catch {
      exportStatus('Nhập địa chỉ HTTPS của máy Windows trong Tailscale.');
      return;
    }
    $('skp-connect').disabled = true;
    $('skp-address').readOnly = true;
    exportStatus('Đang kiểm tra bộ xuất SKP…');
    try {
      const result = await fetch(endpoint.origin + '/capabilities', { signal: AbortSignal.timeout(7000), redirect: 'error' });
      if (!result.ok) throw new Error('Exporter unavailable');
      const capabilities = await result.json();
      if (!capabilities.skp) {
        exportStatus('Đã kết nối với Windows. Hãy kiểm tra bộ xuất SketchUp trên máy đó.');
        return;
      }
      exporterOrigin = endpoint.origin;
      nativeExportAvailable = true;
      nativeWallReference = capabilities.pointWallReference === true;
      $('skp-address').value = exporterOrigin;
      try { localStorage.setItem(skpSettingsKey, exporterOrigin); } catch {}
      $('skp-link').open = false;
      exportStatus();
    } catch {
      exportStatus('Chưa kết nối được. Kiểm tra Tailscale trên điện thoại và máy Windows đang chạy Đo Hiện Trạng.');
    } finally {
      $('skp-connect').disabled = false;
      $('skp-address').readOnly = false;
    }
  }

  if (supportsPrivateExporter) {
    $('skp-link').hidden = false;
    try { $('skp-address').value = localStorage.getItem(skpSettingsKey) ?? ''; } catch {}
    $('skp-connect').onclick = connectPrivateExporter;
    $('skp-address').oninput = () => {
      nativeExportAvailable = false;
      exporterOrigin = '';
      exportStatus();
    };
  }

  $('export').onclick = () => {
    const active = room();
    const hasPointModel = geometry.pointSegments(active).length > 0 || !!active.pointOpenings?.length;
    const hasOutline = !getModel().error;
    if (!hasPointModel && !hasOutline) return;
    $('export-source-field').hidden = !hasPointModel || !hasOutline;
    source.value = hasPointModel && (isPointView() || !hasOutline || active.pointOpenings?.length) ? 'points' : 'outline';
    selectExportModel();
    $('export-dialog').showModal();
    if (supportsPrivateExporter && !nativeExportAvailable && $('skp-address').value) connectPrivateExporter();
  };
  source.onchange = selectExportModel;

  $('download-skp').onclick = async () => {
    if ($('download-skp').disabled || !selectedModel) return;
    const label = exportName();
    const active = room();
    const { name, shape, height, wall, slab, length, width, tolerance, edges, points, pointPathStart, pointOpenings, pointWallReference, stairs } = active;
    const payload = source.value === 'points' ? {
      source: 'points', room: { name, height, wall, points, pointPathStart, pointOpenings, pointWallReference, stairs }
    } : { name, shape, height, wall, slab, length, width, tolerance, edges, stairs };
    exporting = true;
    source.disabled = true;
    exportStatus();
    try {
      const result = await fetch(exporterOrigin + '/export-skp', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        signal: AbortSignal.timeout(33000), redirect: 'error'
      });
      if (!result.ok) throw new Error((await result.json()).error);
      download(await result.blob(), label + '.skp', 'application/octet-stream');
      $('export-status').textContent = 'Đã tạo tệp SKP.';
      $('export-dialog').close();
      toast('Đã xuất ' + label + '.skp');
    } catch (error) {
      $('export-status').textContent = error.name === 'TypeError' || error.name === 'TimeoutError' ?
        'Không truy cập được bộ xuất SKP. Bạn vẫn có thể tải DAE.' : error.message;
    } finally {
      exporting = false;
      source.disabled = false;
      const status = $('export-status').textContent;
      exportStatus(status);
    }
  };

  $('download-dae').onclick = () => {
    if (!selectedModel || selectedModel.error) return;
    const label = exportName();
    download(geometry.collada(label, selectedModel.meshes), label + '.dae', 'model/vnd.collada+xml');
    $('export-dialog').close();
    toast('Đã tạo tệp DAE. Mở SketchUp và chọn File → Import.');
  };
  $('backup').onclick = () => {
    const project = getProject();
    download(JSON.stringify(project, null, 2), fileName(project.name, 'cong-trinh') + '.json', 'application/json');
  };
  $('restore').onclick = () => $('restore-file').click();
  $('restore-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 3000000) throw new Error('Tệp dự phòng lớn hơn 3 MB.');
      const loaded = SurveyProject.validate(JSON.parse(await file.text()));
      if (!window.confirm('Thay công trình đang mở bằng “' + (loaded.name.trim() || 'Công trình') + '”?')) return;
      replaceProject(loaded);
      toast('Đã mở bản dự phòng.');
    } catch (error) {
      toast(error instanceof SyntaxError ? 'Tệp dự phòng không phải JSON hợp lệ.' : error.message);
    }
  });

  if (localExporter) {
    fetch('/capabilities').then(response => response.json()).then(capabilities => {
      nativeExportAvailable = capabilities.skp === true;
      nativeWallReference = capabilities.pointWallReference === true;
      if (nativeExportAvailable && $('export-dialog').open && !exporting) {
        exportStatus('Mở trực tiếp tệp SKP trong SketchUp. Để nhập DAE, dùng File → Import.');
      }
    }).catch(() => {});
  }
}
