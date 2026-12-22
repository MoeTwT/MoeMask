(function applyTimezone(timeZone) {
  const NativeDate = Date;
  const Formatter = Intl.DateTimeFormat;
  const proto = NativeDate.prototype;
  const getTime = proto.getTime;

  // Derive the wall clock from each instant, including historical offsets and DST.
  const clock = new Formatter('en-US-u-ca-gregory-nu-latn', {
    timeZone, timeZoneName: 'longOffset', hourCycle: 'h23', era: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const zoneName = new Formatter('en-US', {timeZone, timeZoneName: 'long'});
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let last;
  function parts(date) {
    const epoch = getTime.call(date);
    if (!Number.isFinite(epoch)) return null;
    if (last?.epoch === epoch) return last;
    const p = {epoch};
    for (const {type, value} of clock.formatToParts(epoch)) p[type] = value;
    p.year = p.era === 'BC' ? 1 - Number(p.year) : Number(p.year);
    const offset = p.timeZoneName === 'GMT' ? '+00:00' : p.timeZoneName.slice(3);
    p.offset = (offset[0] === '-' ? 1 : -1) *
      (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6))) || 0;
    p.gmt = 'GMT' + offset.slice(0, 3) + offset.slice(4, 6);
    last = p;
    return p;
  }

  function dateString(p) {
    const year = (p.year < 0 ? '-' : '') + String(Math.abs(p.year)).padStart(4, '0');
    return [p.weekday, months[p.month - 1], p.day, year].join(' ');
  }
  function timeString(p) {
    const name = zoneName.formatToParts(p.epoch).find(item => item.type === 'timeZoneName').value;
    return [p.hour, p.minute, p.second].join(':') + ' ' + p.gmt + ' (' + name + ')';
  }

  const getters = {
    getFullYear: p => p.year,
    getYear: p => p.year - 1900,
    getMonth: p => p.month - 1,
    getDate: p => Number(p.day),
    getDay: p => weekdays.indexOf(p.weekday),
    getHours: p => Number(p.hour),
    getMinutes: p => Number(p.minute),
    getSeconds: p => Number(p.second),
    getTimezoneOffset: p => p.offset,
  };
  for (const [key, read] of Object.entries(getters)) {
    proto[key] = function () {
      const p = parts(this);
      return p ? read(p) : NaN;
    };
  }
  for (const [key, render] of Object.entries({
    toDateString: dateString, toTimeString: timeString,
    toString: p => dateString(p) + ' ' + timeString(p),
  })) {
    proto[key] = function () {
      const p = parts(this);
      return p ? render(p) : 'Invalid Date';
    };
  }

  // Preserve inherited and non-enumerable options. Native formatters handle null
  // and explicit time zones, including invalid ones, without rewriting them.
  function optionsFor(options) {
    if (options === null) return options;
    return Object.create(options === undefined ? null : Object(options), {
      timeZone: {get() {
        const explicit = options?.timeZone;
        return explicit === undefined ? timeZone : explicit;
      }},
    });
  }
  for (const key of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const native = proto[key];
    proto[key] = function (locales, options) {
      return native.call(this, locales, optionsFor(options));
    };
  }

  Intl.DateTimeFormat = new Proxy(Formatter, {
    apply(target, receiver, [locales, options]) {
      return Reflect.apply(target, receiver, [locales, optionsFor(options)]);
    },
    construct(target, [locales, options], newTarget) {
      return Reflect.construct(target, [locales, optionsFor(options)], newTarget);
    },
  });
  Formatter.prototype.constructor = Intl.DateTimeFormat;

  // Date() as a function returns local text. Leave construction, parsing, mutation,
  // epoch values and UTC methods to the engine.
  globalThis.Date = new Proxy(NativeDate, {
    apply() { return new NativeDate().toString(); },
  });
  proto.constructor = globalThis.Date;
})
