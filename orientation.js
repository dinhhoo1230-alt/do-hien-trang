'use strict';

const SurveyOrientation = (() => {
  const degrees = Math.PI / 180;
  const normalize = angle => (angle % 360 + 360) % 360;
  const signedAngle = angle => normalize(angle + 180) - 180;
  const elevation = up => Math.asin(Math.max(-1, Math.min(1, up))) / degrees;

  function direction(yaw, pitch) {
    const horizontal = Math.cos(pitch * degrees);
    return [Math.cos(yaw * degrees) * horizontal, Math.sin(yaw * degrees) * horizontal, Math.sin(pitch * degrees)];
  }

  function readAim(event, axis = 'camera') {
    if (!Number.isFinite(event.beta) || (axis === 'camera' && !Number.isFinite(event.gamma))) return;
    const [a, b, g] = [event.alpha, event.beta, event.gamma].map(angle => angle * degrees);
    // Rotate the physical top edge (+Y) or the rear camera axis (-Z) into the world frame.
    const up = axis === 'top' ? Math.sin(b) : -Math.cos(b) * Math.cos(g);
    const pitch = elevation(up);
    const source = event.absolute || event.type === 'deviceorientationabsolute' ? 'absolute' : 'relative';
    if (!Number.isFinite(event.alpha)) return { source, axis, level: false, pitch };
    const ray = axis === 'top'
      ? [-Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b), up]
      : [-Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g),
        -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g), up];
    return { source, axis, level: true, pitch, ray };
  }

  function aimInRoom([x, y, z], [forwardX, forwardY]) {
    return [forwardX * x + forwardY * y, forwardX * y - forwardY * x, z];
  }

  function aimAngles([x, y, z]) {
    const yaw = Math.hypot(x, y) < 0.00001 ? null : signedAngle(Math.atan2(y, x) / degrees);
    return { yaw, pitch: elevation(z) };
  }

  class Sensor {
    constructor(onChange, getAxis) {
      this.onChange = onChange;
      this.session = 0;
      this.receive = event => {
        const sample = readAim(event, getAxis());
        if (!sample) return;
        if (this.sample?.source === 'absolute' && this.sample.axis === sample.axis &&
            this.sample.level && sample.source === 'relative') return;
        const now = performance.now();
        const reference = this.stableSample;
        const moved = reference?.level && sample.level &&
          sample.ray.reduce((dot, value, index) => dot + value * reference.ray[index], 0) < Math.cos(1.5 * degrees);
        if (!this.sample || this.sample.source !== sample.source || this.sample.axis !== sample.axis ||
            !sample.level || !this.sample.level || moved) {
          this.stableSample = sample;
          this.stableSince = now;
        }
        this.sample = sample;
        this.onChange();
      };
    }

    get stable() {
      return this.sample?.level && performance.now() - this.stableSince >= 350;
    }

    stop() {
      this.session++;
      clearInterval(this.timer);
      window.removeEventListener('deviceorientation', this.receive);
      window.removeEventListener('deviceorientationabsolute', this.receive);
      this.sample = undefined;
      this.status = '';
      this.waiting = false;
      this.requestingPermission = false;
    }

    async start() {
      this.stop();
      const session = this.session;
      const orientation = window.DeviceOrientationEvent;
      try {
        if (!window.isSecureContext) throw new Error('Mở trang qua HTTPS trên điện thoại để bật cảm biến.');
        if (!orientation) throw new Error('Trình duyệt này không cung cấp cảm biến hướng.');
        if (typeof orientation.requestPermission === 'function') {
          this.requestingPermission = true;
          this.waiting = true;
          this.status = 'Đang chờ bạn cấp quyền cảm biến…';
          this.onChange();
          const permission = await orientation.requestPermission();
          if (session !== this.session) return;
          this.requestingPermission = false;
          if (permission !== 'granted') throw new Error('Chưa có quyền cảm biến hướng.');
        }
        this.status = 'Đang chờ tín hiệu từ điện thoại…';
        this.waiting = true;
        const startedAt = performance.now();
        window.addEventListener('deviceorientation', this.receive);
        window.addEventListener('deviceorientationabsolute', this.receive);
        this.timer = setInterval(() => {
          if (this.sample) this.waiting = false;
          else if (performance.now() - startedAt > 4000) {
            this.waiting = false;
            this.status = 'Chưa nhận được tín hiệu cảm biến. Bạn có thể thử lại hoặc dùng mô phỏng.';
          }
          this.onChange();
        }, 120);
      } catch (error) {
        if (session !== this.session) return;
        this.waiting = false;
        this.requestingPermission = false;
        this.status = error instanceof Error ? error.message : 'Không bật được cảm biến hướng.';
      }
      this.onChange();
    }
  }

  return { Sensor, normalize, direction, aimInRoom, aimAngles };
})();
