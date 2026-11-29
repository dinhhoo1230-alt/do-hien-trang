'use strict';

function createSurveyMeasurementTool({ $, room, fieldNames, fmt, refreshMeasurements }) {
  const geometry = SurveyGeometry;
  const disto = { service: '3ab10100-f831-4395-b29d-570977d5bf94', distance: '3ab10101-f831-4395-b29d-570977d5bf94' };
  let device;
  let characteristic;
  let connecting = false;
  let horizontal;
  let previousFocusedField = '';

  function populateTargets() {
    const select = $('measurement-target');
    const active = room();
    const current = select.value;
    const entries = Object.entries(fieldNames).filter(([key]) => active.shape === 'rectangle' || !['length', 'width'].includes(key));
    if (active.shape === 'polygon') {
      entries.unshift(...active.edges.map((_, index) => ['edge:' + index, 'Cạnh ' + (index + 1) + ' · Độ dài']));
    }
    select.replaceChildren(new Option('Chọn một kích thước', ''), ...entries.map(([value, label]) => new Option(label, value)));
    select.value = entries.some(([key]) => key === current) ? current : '';
  }

  function rememberTarget(target) {
    previousFocusedField = target;
  }

  function resetTarget() {
    previousFocusedField = '';
    $('measurement-target').value = '';
  }

  const deviceDialog = $('device-dialog');
  $('device-button').onclick = () => {
    populateTargets();
    const select = $('measurement-target');
    if ([...select.options].some(option => option.value === previousFocusedField)) select.value = previousFocusedField;
    deviceDialog.showModal();
  };
  deviceDialog.addEventListener('close', resetTarget);

  function applyMeasurement(mm) {
    if (!Number.isFinite(mm)) return 'Số đo không hợp lệ. Hãy kiểm tra giá trị và đơn vị.';
    const select = $('measurement-target');
    const key = select.value;
    if (!deviceDialog.open || !key) return 'Hãy chọn ô nhận để lưu số đo.';
    const active = room();
    const text = String(Math.round(mm * 100) / 100);
    if (key.startsWith('edge:')) active.edges[Number(key.slice(5))].length = text;
    else active[key] = text;
    const label = select.selectedOptions[0].textContent;
    resetTarget();
    refreshMeasurements();
    return 'Đã điền ' + fmt(mm, 2) + ' mm vào ' + label + '.';
  }

  function readKeyboard() {
    const input = $('keyboard-reading');
    const mm = geometry.parseDistance(input.value, $('keyboard-unit').value);
    const selected = $('measurement-target').value;
    $('keyboard-status').textContent = applyMeasurement(mm);
    if (Number.isFinite(mm) && selected) input.value = '';
  }
  $('apply-keyboard').onclick = readKeyboard;
  $('keyboard-reading').addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    readKeyboard();
  });

  function updateSlope() {
    $('slope-apply-status').hidden = true;
    const length = geometry.parseDistance($('slope-length').value);
    const angle = geometry.parseNumber($('slope-angle').value);
    if (!Number.isFinite(length) || !Number.isFinite(angle) || Math.abs(angle) > 90) {
      horizontal = NaN;
      $('apply-horizontal').disabled = true;
      $('slope-result').textContent = 'Nhập khoảng cách và góc từ −90° đến 90°.';
      return;
    }
    horizontal = length * Math.cos(angle * Math.PI / 180);
    const vertical = length * Math.sin(angle * Math.PI / 180);
    $('apply-horizontal').disabled = horizontal < 1;
    $('slope-result').textContent = 'Khoảng ngang ' + fmt(horizontal, 2) + ' mm · Chênh cao ' + fmt(vertical, 2) + ' mm';
  }
  $('slope-length').addEventListener('input', updateSlope);
  $('slope-angle').addEventListener('input', updateSlope);
  $('apply-horizontal').onclick = () => {
    const status = $('slope-apply-status');
    status.textContent = applyMeasurement(horizontal);
    status.hidden = false;
  };

  function setBleStatus(message) {
    $('ble-status').textContent = message;
    const connected = Boolean(characteristic && device?.gatt.connected);
    $('device-dot').classList.toggle('connected', connected);
    $('connect-ble').disabled = connected || connecting;
    $('disconnect-ble').disabled = !connected;
  }

  function clearBluetooth() {
    characteristic?.removeEventListener('characteristicvaluechanged', readDistance);
    device?.removeEventListener('gattserverdisconnected', handleDisconnect);
    if (device?.gatt.connected) device.gatt.disconnect();
    characteristic = undefined;
    device = undefined;
  }
  function handleDisconnect() {
    clearBluetooth();
    setBleStatus('Mất kết nối với thước. Bấm kết nối để thử lại.');
  }
  function readDistance(event) {
    const data = event.target.value;
    const mm = data?.byteLength === 4 ? data.getFloat32(0, true) * 1000 : NaN;
    if (!Number.isFinite(mm) || !Number.isFinite(geometry.parseDistance(mm))) {
      setBleStatus('Đã nhận gói dữ liệu nhưng không đọc được khoảng cách.');
      return;
    }
    const reading = Math.round(mm * 1000) / 1000;
    setBleStatus(deviceDialog.open && $('measurement-target').value ? applyMeasurement(reading) :
      'Đã nhận ' + fmt(reading, 2) + ' mm. Chọn ô nhận rồi gửi phép đo mới để lưu.');
  }

  $('connect-ble').onclick = async () => {
    if (!navigator.bluetooth) {
      setBleStatus('Web Bluetooth không khả dụng. Mở ứng dụng bằng Chrome hoặc Edge trên Windows và kiểm tra Bluetooth.');
      return;
    }
    connecting = true;
    setBleStatus('Đang tìm thước Leica DISTO…');
    let status;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [disto.service] }, { namePrefix: 'DISTO' }, { namePrefix: 'Leica DISTO' }],
        optionalServices: [disto.service]
      });
      device.addEventListener('gattserverdisconnected', handleDisconnect);
      const gatt = await device.gatt.connect();
      const service = await gatt.getPrimaryService(disto.service);
      characteristic = await service.getCharacteristic(disto.distance);
      characteristic.addEventListener('characteristicvaluechanged', readDistance);
      await characteristic.startNotifications();
      status = 'Đã kết nối ' + (device?.name || 'Leica DISTO') + '. Chọn ô nhận và gửi số đo từ thước.';
    } catch (error) {
      clearBluetooth();
      status = error.name === 'NotFoundError' ? 'Chưa chọn thước hoặc chưa tìm thấy thước phù hợp.' :
        'Kết nối chưa thành công. Kiểm tra thước đang bật Bluetooth và chưa kết nối ứng dụng khác.';
    } finally {
      connecting = false;
      setBleStatus(status);
    }
  };

  $('disconnect-ble').onclick = () => {
    clearBluetooth();
    setBleStatus('Đã ngắt Bluetooth.');
  };

  return { populateTargets, rememberTarget, resetTarget };
}
