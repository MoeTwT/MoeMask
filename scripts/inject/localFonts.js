(function applyLocalFonts(mode) {
  if (mode !== 'block') return;

  function deny() {
    throw new DOMException('Local font access is restricted.', 'NotAllowedError');
  }

  // Do not add a new enumeration API on browsers or origins without one.
  if (typeof globalThis.queryLocalFonts === 'function') {
    Reflect.defineProperty(globalThis, 'queryLocalFonts', {
      value: async function queryLocalFonts() { deny(); },
    });
  }

  // Leave web fonts and binary font data alone. Reject mixed JS source lists
  // containing local() too, so a successful fallback cannot reveal a local hit.
  const Face = globalThis.FontFace;
  if (typeof Face === 'function') {
    const protectedFace = new Proxy(Face, {
      construct(target, args, newTarget) {
        const source = args[1];
        if (args.length >= 2 && !ArrayBuffer.isView(source) && !(source instanceof ArrayBuffer)) {
          const text = String(source);
          // CSS escapes can spell the local() function in several ways.
          const decoded = text.replace(/\\([a-f0-9]{1,6})\s?|\\(.)/gi, (_, hex, char) =>
            hex ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16))) : char);
          if (/\blocal\s*\(/i.test(decoded)) deny();
          args[1] = text;
        }
        return Reflect.construct(target, args, newTarget);
      },
    });
    if (Reflect.defineProperty(globalThis, 'FontFace', {value: protectedFace}) &&
        Face.prototype.constructor === Face) {
      Reflect.defineProperty(Face.prototype, 'constructor', {value: protectedFace});
    }
  }

  // Use the browser's CSS shorthand parser on an unattached element. A named
  // family declared by the page is still available for rendering and loading.
  // This does not restrict stylesheets, CSS local() or DOM layout measurements.
  const style = document.createElementNS('http://www.w3.org/1999/xhtml', 'span').style;
  const generic = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong)$/i;
  const name = family => family.trim().replace(/^(['"])(.*)\1$/, '$2').toLowerCase();
  function allowed(family) {
    if (generic.test(family)) return true;
    const normalized = name(family);
    for (const face of document.fonts) {
      if (name(face.family) === normalized) return true;
    }
    return false;
  }

  function restrict(font, drawing) {
    style.font = '';
    style.font = font;
    if (!style.fontFamily) return font; // Keep native errors for invalid syntax.
    const families = style.fontFamily.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,"'\s][^,"']*/g);
    if (!families) return font;
    const retained = families.map(item => item.trim()).filter(allowed);
    if (retained.length === families.length) return font;
    if (!retained.length && !drawing) return null;
    style.fontFamily = retained.join(', ') || 'sans-serif';
    return style.font || style.fontSize + ' sans-serif';
  }

  const set = globalThis.FontFaceSet?.prototype;
  for (const key of ['check', 'load']) {
    const original = set?.[key];
    if (typeof original !== 'function') continue;
    Reflect.defineProperty(set, key, {value: new Proxy(original, {
      apply(target, receiver, args) {
        if (receiver === document.fonts && args.length) {
          args[0] = restrict(String(args[0]), false);
          if (args[0] === null) return key === 'check' ? false : Promise.resolve([]);
        }
        return Reflect.apply(target, receiver, args);
      },
    })});
  }

  // Filter at assignment so measureText, fillText and strokeText agree. Keep
  // the page's fallback family, size and weight wherever the parser permits.
  for (const Context of [globalThis.CanvasRenderingContext2D, globalThis.OffscreenCanvasRenderingContext2D]) {
    if (!Context) continue;
    const descriptor = Object.getOwnPropertyDescriptor(Context.prototype, 'font');
    if (!descriptor?.set) continue;
    const setter = descriptor.set;
    Reflect.defineProperty(Context.prototype, 'font', {
      ...descriptor,
      set(font) {
        return Reflect.apply(setter, this, [restrict(String(font), true)]);
      },
    });
  }
})
