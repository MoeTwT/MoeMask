(function protectAudio(mode) {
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
