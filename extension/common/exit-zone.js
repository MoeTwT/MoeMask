'use strict';

// Only these packaged IANA names can select a preset. The lookup service
// supplies neither script paths nor code. Keep the list stable across builds.
globalThis.MoeExitZone = (() => {
  const zones = Object.freeze(`
    Africa/Abidjan Africa/Accra Africa/Addis_Ababa Africa/Algiers Africa/Asmara Africa/Asmera Africa/Bamako
    Africa/Bangui Africa/Banjul Africa/Bissau Africa/Blantyre Africa/Brazzaville Africa/Bujumbura
    Africa/Cairo Africa/Casablanca Africa/Ceuta Africa/Conakry Africa/Dakar Africa/Dar_es_Salaam
    Africa/Djibouti Africa/Douala Africa/El_Aaiun Africa/Freetown Africa/Gaborone Africa/Harare
    Africa/Johannesburg Africa/Juba Africa/Kampala Africa/Khartoum Africa/Kigali Africa/Kinshasa Africa/Lagos
    Africa/Libreville Africa/Lome Africa/Luanda Africa/Lubumbashi Africa/Lusaka Africa/Malabo Africa/Maputo
    Africa/Maseru Africa/Mbabane Africa/Mogadishu Africa/Monrovia Africa/Nairobi Africa/Ndjamena
    Africa/Niamey Africa/Nouakchott Africa/Ouagadougou Africa/Porto-Novo Africa/Sao_Tome Africa/Tripoli
    Africa/Tunis Africa/Windhoek America/Adak America/Anchorage America/Anguilla America/Antigua
    America/Araguaina America/Argentina/Buenos_Aires America/Argentina/Catamarca America/Argentina/Cordoba
    America/Argentina/Jujuy America/Argentina/La_Rioja America/Argentina/Mendoza
    America/Argentina/Rio_Gallegos America/Argentina/Salta America/Argentina/San_Juan
    America/Argentina/San_Luis America/Argentina/Tucuman America/Argentina/Ushuaia America/Aruba
    America/Asuncion America/Atikokan America/Bahia America/Bahia_Banderas America/Barbados America/Belem
    America/Belize America/Blanc-Sablon America/Boa_Vista America/Bogota America/Boise America/Buenos_Aires
    America/Cambridge_Bay America/Campo_Grande America/Cancun America/Caracas America/Catamarca
    America/Cayenne America/Cayman America/Chicago America/Chihuahua America/Ciudad_Juarez
    America/Coral_Harbour America/Cordoba America/Costa_Rica America/Coyhaique America/Creston America/Cuiaba
    America/Curacao America/Danmarkshavn America/Dawson America/Dawson_Creek America/Denver America/Detroit
    America/Dominica America/Edmonton America/Eirunepe America/El_Salvador America/Fort_Nelson
    America/Fortaleza America/Glace_Bay America/Godthab America/Goose_Bay America/Grand_Turk America/Grenada
    America/Guadeloupe America/Guatemala America/Guayaquil America/Guyana America/Halifax America/Havana
    America/Hermosillo America/Indiana/Indianapolis America/Indiana/Knox America/Indiana/Marengo
    America/Indiana/Petersburg America/Indiana/Tell_City America/Indiana/Vevay America/Indiana/Vincennes
    America/Indiana/Winamac America/Indianapolis America/Inuvik America/Iqaluit America/Jamaica America/Jujuy
    America/Juneau America/Kentucky/Louisville America/Kentucky/Monticello America/Kralendijk America/La_Paz
    America/Lima America/Los_Angeles America/Louisville America/Lower_Princes America/Maceio America/Managua
    America/Manaus America/Marigot America/Martinique America/Matamoros America/Mazatlan America/Mendoza
    America/Menominee America/Merida America/Metlakatla America/Mexico_City America/Miquelon America/Moncton
    America/Monterrey America/Montevideo America/Montserrat America/Nassau America/New_York America/Nome
    America/Noronha America/North_Dakota/Beulah America/North_Dakota/Center America/North_Dakota/New_Salem
    America/Nuuk America/Ojinaga America/Panama America/Paramaribo America/Phoenix America/Port-au-Prince
    America/Port_of_Spain America/Porto_Velho America/Puerto_Rico America/Punta_Arenas America/Rankin_Inlet
    America/Recife America/Regina America/Resolute America/Rio_Branco America/Santarem America/Santiago
    America/Santo_Domingo America/Sao_Paulo America/Scoresbysund America/Sitka America/St_Barthelemy
    America/St_Johns America/St_Kitts America/St_Lucia America/St_Thomas America/St_Vincent
    America/Swift_Current America/Tegucigalpa America/Thule America/Tijuana America/Toronto America/Tortola
    America/Vancouver America/Whitehorse America/Winnipeg America/Yakutat Antarctica/Casey Antarctica/Davis
    Antarctica/DumontDUrville Antarctica/Macquarie Antarctica/Mawson Antarctica/McMurdo Antarctica/Palmer
    Antarctica/Rothera Antarctica/Syowa Antarctica/Troll Antarctica/Vostok Arctic/Longyearbyen Asia/Aden
    Asia/Almaty Asia/Amman Asia/Anadyr Asia/Aqtau Asia/Aqtobe Asia/Ashgabat Asia/Atyrau Asia/Baghdad
    Asia/Bahrain Asia/Baku Asia/Bangkok Asia/Barnaul Asia/Beirut Asia/Bishkek Asia/Brunei Asia/Calcutta
    Asia/Chita Asia/Colombo Asia/Damascus Asia/Dhaka Asia/Dili Asia/Dubai Asia/Dushanbe Asia/Famagusta
    Asia/Gaza Asia/Hebron Asia/Ho_Chi_Minh Asia/Hong_Kong Asia/Hovd Asia/Irkutsk Asia/Jakarta Asia/Jayapura
    Asia/Jerusalem Asia/Kabul Asia/Kamchatka Asia/Karachi Asia/Kathmandu Asia/Katmandu Asia/Khandyga
    Asia/Kolkata Asia/Krasnoyarsk Asia/Kuala_Lumpur Asia/Kuching Asia/Kuwait Asia/Macau Asia/Magadan
    Asia/Makassar Asia/Manila Asia/Muscat Asia/Nicosia Asia/Novokuznetsk Asia/Novosibirsk Asia/Omsk Asia/Oral
    Asia/Phnom_Penh Asia/Pontianak Asia/Pyongyang Asia/Qatar Asia/Qostanay Asia/Qyzylorda Asia/Rangoon
    Asia/Riyadh Asia/Saigon Asia/Sakhalin Asia/Samarkand Asia/Seoul Asia/Shanghai Asia/Singapore
    Asia/Srednekolymsk Asia/Taipei Asia/Tashkent Asia/Tbilisi Asia/Tehran Asia/Thimphu Asia/Tokyo Asia/Tomsk
    Asia/Ulaanbaatar Asia/Urumqi Asia/Ust-Nera Asia/Vientiane Asia/Vladivostok Asia/Yakutsk Asia/Yangon
    Asia/Yekaterinburg Asia/Yerevan Atlantic/Azores Atlantic/Bermuda Atlantic/Canary Atlantic/Cape_Verde
    Atlantic/Faeroe Atlantic/Faroe Atlantic/Madeira Atlantic/Reykjavik Atlantic/South_Georgia
    Atlantic/St_Helena Atlantic/Stanley Australia/Adelaide Australia/Brisbane Australia/Broken_Hill
    Australia/Darwin Australia/Eucla Australia/Hobart Australia/Lindeman Australia/Lord_Howe
    Australia/Melbourne Australia/Perth Australia/Sydney Europe/Amsterdam Europe/Andorra Europe/Astrakhan
    Europe/Athens Europe/Belgrade Europe/Berlin Europe/Bratislava Europe/Brussels Europe/Bucharest
    Europe/Budapest Europe/Busingen Europe/Chisinau Europe/Copenhagen Europe/Dublin Europe/Gibraltar
    Europe/Guernsey Europe/Helsinki Europe/Isle_of_Man Europe/Istanbul Europe/Jersey Europe/Kaliningrad
    Europe/Kiev Europe/Kirov Europe/Kyiv Europe/Lisbon Europe/Ljubljana Europe/London Europe/Luxembourg
    Europe/Madrid Europe/Malta Europe/Mariehamn Europe/Minsk Europe/Monaco Europe/Moscow Europe/Oslo
    Europe/Paris Europe/Podgorica Europe/Prague Europe/Riga Europe/Rome Europe/Samara Europe/San_Marino
    Europe/Sarajevo Europe/Saratov Europe/Simferopol Europe/Skopje Europe/Sofia Europe/Stockholm
    Europe/Tallinn Europe/Tirane Europe/Ulyanovsk Europe/Vaduz Europe/Vatican Europe/Vienna Europe/Vilnius
    Europe/Volgograd Europe/Warsaw Europe/Zagreb Europe/Zurich Indian/Antananarivo Indian/Chagos
    Indian/Christmas Indian/Cocos Indian/Comoro Indian/Kerguelen Indian/Mahe Indian/Maldives Indian/Mauritius
    Indian/Mayotte Indian/Reunion Pacific/Apia Pacific/Auckland Pacific/Bougainville Pacific/Chatham
    Pacific/Chuuk Pacific/Easter Pacific/Efate Pacific/Enderbury Pacific/Fakaofo Pacific/Fiji
    Pacific/Funafuti Pacific/Galapagos Pacific/Gambier Pacific/Guadalcanal Pacific/Guam Pacific/Honolulu
    Pacific/Kanton Pacific/Kiritimati Pacific/Kosrae Pacific/Kwajalein Pacific/Majuro Pacific/Marquesas
    Pacific/Midway Pacific/Nauru Pacific/Niue Pacific/Norfolk Pacific/Noumea Pacific/Pago_Pago Pacific/Palau
    Pacific/Pitcairn Pacific/Pohnpei Pacific/Ponape Pacific/Port_Moresby Pacific/Rarotonga Pacific/Saipan
    Pacific/Tahiti Pacific/Tarawa Pacific/Tongatapu Pacific/Truk Pacific/Wake Pacific/Wallis UTC
  `.trim().split(/\s+/));
  const alarm = 'moemask-exit-zone';
  const standard = '';
  const maxSources = 4;
  const period = 30;
  const interval = period * 60000;
  const maxBytes = 16384;

  function endpoint(value) {
    if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) throw Error('Invalid endpoint');
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        url.href.includes('?') || url.href.includes('#') || url.href.length > 512 ||
        !/^[a-z0-9.-]+$/.test(url.hostname) || url.hostname.endsWith('.')) throw Error('Invalid endpoint');
    return {url: url.href, origins: ['https://' + url.hostname + '/*']};
  }

  function parse(text) {
    const name = text.trim();
    if (!/^[a-zA-Z_]+(?:\/[a-zA-Z0-9_+-]+){0,2}$/.test(name)) throw Error('Invalid zone');
    const canonical = new Intl.DateTimeFormat('en', {timeZone: name}).resolvedOptions().timeZone;
    if (zones.includes(canonical)) return canonical;
    if (zones.includes(name)) return name;
    throw Error('Unknown zone');
  }

  // Legacy single-source records remain single-source. No implicit providers.
  function selection(saved, groups) {
    if (!saved) return null;
    // Existing single-group records keep exactly their original scope.
    const ids = saved.groups === undefined ? [saved.group] : saved.groups;
    const fallback = saved.fallback === true;
    if (!Array.isArray(ids) || ids.length > MoeRules.maxGroups || (!ids.length && !fallback) ||
        new Set(ids).size !== ids.length || !Array.from(ids).every(id => MoeRules.isGroup(id, groups)) ||
        (saved.fallback !== undefined && typeof saved.fallback !== 'boolean')) return null;
    const inputs = saved.urls === undefined ? [saved.url] : saved.urls;
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > maxSources) return null;
    try {
      const sources = Array.from(inputs, endpoint);
      const urls = sources.map(source => source.url);
      const origins = sources.flatMap(source => source.origins);
      if (new Set(origins).size !== origins.length) return null;
      return {groups: [...ids], fallback, url: urls[0], urls, origins};
    } catch { return null; }
  }

  function effective(config, saved, mode) {
    const selected = selection(saved, config.groups);
    if (!selected) return null;
    let zone;
    if (zones.includes(saved.zone)) {
      try { zone = parse(saved.zone); } catch { /* Browser no longer supports the cached name. */ }
    }
    // Before the first successful response each target keeps its own fixed
    // zone. Synthetic defaults mask the personal group's fields, so use UTC.
    const value = id => zone || config.groups[id]?.timezone || 'UTC';
    const groups = Object.fromEntries(selected.groups.map(id => [id, value(id)]));
    const fallback = selected.fallback && MoeRules.fallback(mode, config.groups) ? value(mode) : null;
    return selected.groups.length || fallback ? {groups, fallback} : null;
  }

  function readZone(text) {
    if (!text.trimStart().startsWith('{')) return parse(text);
    const data = JSON.parse(text);
    if (data.success === false || data.error || data.status === 'fail') throw Error('Lookup failed');
    const zone = data.timezone ?? data.time_zone ?? data.location?.timezone;
    return parse(typeof zone === 'string' ? zone : zone?.id ?? zone?.name);
  }

  function retryTime(response) {
    const after = response.headers.get('retry-after');
    const now = Date.now();
    const until = /^\d+$/.test(after) ? now + Number(after) * 1000 : Date.parse(after);
    return Math.min(8640000000000000, Math.max(now + interval, until || 0));
  }

  async function lookup(url, signal) {
    const response = await fetch(url, {signal, method: 'GET', credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer', headers: {Accept:'text/plain, application/json'}});
    if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel().catch(() => {});
      if ([429, 503].includes(response.status)) return {cooldown:retryTime(response)};
      throw Error('Lookup failed');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', {fatal:true});
    let text = '', length = 0;
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) return {zone:readZone(text + decoder.decode())};
        length += value.length;
        if (length > maxBytes) throw Error('Invalid length');
        text += decoder.decode(value, {stream:true});
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }

  function start(api, refresh) {
    const local = api.storage.local;
    let generation = 0, flight, controller;
    // Serialize storage commits, never block site protection on the network.
    let writes = Promise.resolve();
    function serialize(fn) {
      const result = writes.then(fn);
      writes = result.catch(() => {});
      return result;
    }
    async function state() {
      const {exitZone, config, fallback} = await local.get(['exitZone', 'config', 'fallback']);
      const groups = config?.groups ?? MoeRules.defaults().groups;
      const selected = selection(exitZone, groups);
      const enabled = Boolean(MoeRules.fallback(fallback, groups));
      return {saved:exitZone, groups, selected, enabled};
    }

    async function schedule() {
      if (!(await state()).selected) return api.alarms.clear(alarm);
      await api.alarms.create(alarm, {periodInMinutes: period});
    }

    async function probe(token, onBoot) {
      await writes;
      const {saved, selected, enabled} = await state();
      if (!selected || (!selected.groups.length && !enabled) || token !== generation) return false;
      const now = Date.now();
      const last = saved.attempted ?? saved.checked;
      if (onBoot && last <= now && now - last < interval) return !saved.failed;
      const {urls, origins} = selected;
      const cooldowns = urls.map((_, i) => saved.cooldowns?.[i] > now ? saved.cooldowns[i] : 0);
      // Advance on failure too. Never fan a single lookup out to other hosts.
      const start = Number.isInteger(saved.next) && urls[saved.next] ? saved.next : 0;
      let index = -1;
      for (let offset = 0; offset < urls.length; offset++) {
        const i = (start + offset) % urls.length;
        if (!cooldowns[i] && await api.permissions.contains({origins:[origins[i]]})) {
          index = i;
          break;
        }
      }
      if (token !== generation) return false;
      const attempt = {...saved, failed:true, attempted:now, cooldowns};
      let zone;
      if (index >= 0) {
        attempt.lastSource = urls[index];
        attempt.next = (index + 1) % urls.length;
        const request = new AbortController();
        controller = request;
        const timeout = setTimeout(() => request.abort(), 8000);
        try {
          const result = await lookup(urls[index], request.signal);
          zone = result.zone;
          cooldowns[index] = result.cooldown ?? 0;
        } catch { /* Retain the last usable zone, never the response or IP. */ }
        finally { clearTimeout(timeout); }
      }
      const changed = await serialize(async () => {
        if (token !== generation) return false;
        const next = zone ? {...attempt, zone, checked: Date.now(), failed:false} : attempt;
        await local.set({exitZone:next});
        return zone && zone !== saved.zone;
      });
      if (changed) {
        try {
          await refresh();
        } catch (error) {
          // A script update can fail even after a valid service response.
          // Do not report this zone as applied or skip retrying it next time.
          await serialize(async () => {
            if (token === generation) await local.set({exitZone:attempt});
          });
          throw error;
        }
      }
      return token === generation && Boolean(zone);
    }
    function check(onBoot = false) {
      if (flight) return flight;
      const token = generation;
      flight = probe(token, onBoot).finally(() => {
        if (token === generation) flight = controller = null;
      });
      return flight;
    }
    async function configure(input) {
      const selected = selection(input);
      if (input !== null && !selected) throw Error('Invalid settings');
      const token = ++generation;
      controller?.abort();
      controller = flight = null;
      await serialize(async () => {
        if (!selected) await local.remove('exitZone');
        else {
          const {saved, groups, selected:old, enabled} = await state();
          const {url, urls, origins, groups:ids, fallback} = selected;
          if (!ids.every(id => MoeRules.isGroup(id, groups)) || (!ids.length && !enabled)) throw Error('Unknown target');
          if (!await api.permissions.contains({origins})) throw Error('Permission missing');
          const same = old?.urls.length === urls.length && urls.every(value => old.urls.includes(value));
          // Keep each host's Retry-After even if the user reorders the list.
          const cooldowns = origins.map(origin => saved?.cooldowns?.[old?.origins.indexOf(origin)] ?? 0);
          const previous = same ? saved : {};
          delete previous.group;
          const next = same && old.urls[saved.next] ? urls.indexOf(old.urls[saved.next]) : 0;
          await local.set({exitZone: {...previous, groups:ids, fallback, url, urls, cooldowns, next}});
        }
        await schedule();
      });
      await refresh();
      return !selected || (token === generation && check());
    }
    const boot = () => serialize(schedule).then(() => check(true)).catch(() => {});
    api.runtime.onStartup.addListener(boot);
    api.runtime.onInstalled.addListener(boot);
    // A default-only selection pauses while default protection is disabled.
    api.storage.onChanged?.addListener((changes, area) => {
      if (area !== 'local' || !changes.fallback) return;
      state().then(({selected, enabled}) => {
        if (enabled && selected?.fallback && !selected.groups.length) return check(true);
      }).catch(() => {});
    });
    api.alarms.onAlarm.addListener(event => {
      // The periodic alarm is scheduled before refresh. The first interval
      // may therefore elapse slightly before 30 minutes since the HTTP call.
      if (event.name === alarm) check().catch(() => {});
    });
    api.runtime.onMessage.addListener((message, sender, reply) => {
      if (sender.id !== api.runtime.id) return;
      const page = sender.url?.split(/[?#]/)[0];
      const options = page === api.runtime.getURL('options.html');
      if (!options && page !== api.runtime.getURL('popup.html')) return;
      if (message.type !== 'checkExitZone' && !(options && message.type === 'setExitZone')) return;
      const work = message.type === 'setExitZone' ? configure(message.settings) : check();
      work.then(ok => reply({ok}), () => reply({error:true}));
      return true;
    });
  }

  return Object.freeze({standard, maxSources, period, endpoint, zones, selection, effective, parse, start});
})();
