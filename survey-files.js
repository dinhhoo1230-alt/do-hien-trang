'use strict';

function setupSurveyFiles({ $, room, getProject, replaceProject, getModel, isPointView, hasOpeningDraft, hasStairDraft, toast }) {
  const geometry = SurveyGeometry;
  const localExporter = location.protocol === 'http:' && location.hostname === '127.0.0.1';
  const supportsPrivateExporter = location.origin === 'https://dinhhoo1230-alt.github.io';
  const skpSettingsKey = 'do-hien-trang-skp-address';
  let nativeExportAvailable = false;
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
    $('download-skp').disabled = !nativeExportAvailable || exporting || !!selectedModel?.error;
    $('download-dae').disabled = !!selectedModel?.error;
    $('export-status').textContent = selectedModel?.error ?? message ?? (exporting ? 'Đang tạo tệp SketchUp…' : nativeExportAvailable ?
      'Tải tệp SKP để mở trực tiếp trong SketchUp.' : supportsPrivateExporter ?
      'Kết nối bộ xuất trên Windows để tải SKP. Bạn cũng có thể tải DAE để nhập vào SketchUp.' :
      'Tải DAE rồi dùng File → Import trong SketchUp. Để xuất SKP, chuyển bản dự phòng JSON sang ứng dụng Windows.');
  }

  function selectExportModel() {
    const active = room();
    const pointModel = source.value === 'points';
    selectedModel = hasStairDraft() ? { error: 'Lưu hoặc đóng bảng cầu thang đang chỉnh sửa trước khi xuất.' } :
      pointModel && hasOpeningDraft() ? { error: 'Lưu ô cửa đang xem trước để xuất tường đúng vị trí.' } :
      SurveyStairs.exportModel(active, pointModel ? 'survey' : 'outline');
    const stairCount = selectedModel.meshes?.filter(mesh => mesh.kind === 'stair').length ?? 0;
    $('export-room').textContent = (active.name.trim() || 'Không gian') + (pointModel ?
      ' · Tường đo nối điểm và ô cửa' : ' · Sàn và tường toàn chiều cao') + (stairCount ? ' · ' + stairCount + ' cầu thang' : '');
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
      if (!(await result.json()).skp) {
        exportStatus('Đã kết nối với Windows. Hãy kiểm tra bộ xuất SketchUp trên máy đó.');
        return;
      }
      exporterOrigin = endpoint.origin;
      nativeExportAvailable = true;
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
    if (exporting || selectedModel?.error || !selectedModel || !nativeExportAvailable) return;
    const label = exportName();
    const active = room();
    const { name, height, wall, points, pointPathStart, pointOpenings, stairs } = active;
    const payload = source.value === 'points' ? { source: 'points', room: { name, height, wall, points, pointPathStart, pointOpenings, stairs } } : active;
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
      $('download-skp').disabled = !nativeExportAvailable || !!selectedModel?.error;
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
      if (nativeExportAvailable && $('export-dialog').open && !exporting) {
        exportStatus('Mở trực tiếp tệp SKP trong SketchUp. Để nhập DAE, dùng File → Import.');
      }
    }).catch(() => {});
  }
}
