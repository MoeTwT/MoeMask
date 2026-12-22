(function protectAudio(mode, seed) {
  if (mode === 'fixed') {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return;

    // Tiny deterministic attenuation (1–4 ppm). Silence, signed zero and
    // the analyser's -Infinity floor stay intact. Never boost clipped samples.
    const gains = new Float32Array(256);
    let state = seed;
    for (let i = 0; i < gains.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      gains[i] = 1 - (1 + 3 * state / 4294967296) * 1e-6;
    }
    function adjust(data, count, offset) {
      // Bound work on long offline mixes while sampling across the full output.
      const stride = Math.max(1, Math.ceil(count / 65536));
      for (let i = 0; i < count; i += stride) {
        data[i] *= gains[offset++ & 255];
      }
    }

    const rendered = new WeakSet();
    function finish(buffer) {
      // Promise and completion event can expose the same live AudioBuffer.
      // Adjust it once, leaving all read, copy and write methods native.
      if (!rendered.has(buffer)) {
        rendered.add(buffer);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          const data = buffer.getChannelData(channel);
          adjust(data, data.length, channel * 97);
        }
      }
      return buffer;
    }
    // Chrome can call an earlier oncomplete handler before a capture listener
    // installed at startRendering(). Protect the first read of the event itself.
    const eventProto = globalThis.OfflineAudioCompletionEvent?.prototype;
    const descriptor = eventProto && Object.getOwnPropertyDescriptor(eventProto, 'renderedBuffer');
    const eventCovered = descriptor?.configurable && descriptor.get &&
      Reflect.defineProperty(eventProto, 'renderedBuffer', {get() {
        const buffer = Reflect.apply(descriptor.get, this, []);
        return this.isTrusted ? finish(buffer) : buffer;
      }});
    function complete(event) {
      if (event.isTrusted) finish(event.renderedBuffer);
    }

    function wrap(prototype, name, after) {
      if (!prototype) return;
      const original = Object.getOwnPropertyDescriptor(prototype, name)?.value;
      if (typeof original !== 'function') return;
      Reflect.defineProperty(prototype, name, {value: function (...args) {
        const result = Reflect.apply(original, this, args);
        return after(this, result, args[0]);
      }});
    }
    for (const context of new Set([globalThis.OfflineAudioContext, globalThis.webkitOfflineAudioContext])) {
      wrap(context?.prototype, 'startRendering', (target, result) => {
        if (!eventCovered) target.addEventListener?.('complete', complete, {capture: true, once: true});
        return result?.then ? result.then(finish) : result;
      });
    }

    // Float analysers overwrite only the prefix of the caller's array. Leave
    // the tail, byte analysers, input audio and real-time playback untouched.
    const analyser = globalThis.AnalyserNode?.prototype;
    for (const [name, size] of [
      ['getFloatFrequencyData', 'frequencyBinCount'],
      ['getFloatTimeDomainData', 'fftSize'],
    ]) {
      wrap(analyser, name, (target, result, data) => {
        adjust(data, Math.min(target[size], data.length), 0);
        return result;
      });
    }
    return;
  }
  if (mode !== 'block') return;

  // Refuse Web Audio construction, including offline rendering. Ordinary media
  // elements can still play as long as the site does not route them via Web Audio.
  function deny() {
    throw new DOMException('Web Audio context creation is disabled.', 'NotAllowedError');
  }
  const replacements = new Map();
  for (const name of ['AudioContext', 'OfflineAudioContext', 'webkitAudioContext', 'webkitOfflineAudioContext']) {
    const original = globalThis[name];
    if (typeof original !== 'function') continue;
    const blocked = replacements.get(original) ?? new Proxy(original, {construct: deny, apply: deny});
    replacements.set(original, blocked);
    if (Reflect.defineProperty(globalThis, name, {value: blocked}) &&
        original.prototype?.constructor === original) {
      Reflect.defineProperty(original.prototype, 'constructor', {value: blocked});
    }
  }
})
