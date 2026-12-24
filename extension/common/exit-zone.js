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
  const standard = 'https://ipapi.co/timezone/';

  function endpoint(value) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        url.href.includes('?') || url.href.includes('#') || url.href.length > 512 ||
        !/^[a-z0-9.-]+$/.test(url.hostname)) throw Error('Invalid endpoint');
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

  function selection(saved) {
    if (!['personal', 'reading'].includes(saved?.group)) return null;
    try {
      return {group: saved.group, ...endpoint(saved.url)};
    } catch { return null; }
  }

  function effective(config, saved) {
    const selected = selection(saved);
    if (!selected) return null;
    const group = selected.group;
    let value = config.groups[group].timezone || 'UTC';
    if (zones.includes(saved.zone)) {
      try { value = parse(saved.zone); } catch { /* Browser no longer supports the cached name. */ }
    }
    return {group, value};
  }

  async function lookup(url, signal) {
    const response = await fetch(url, {signal, method: 'GET', credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer', headers: {Accept:'text/plain'}});
    if (!response.ok || Number(response.headers.get('content-length')) > 128) throw Error('Lookup failed');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', {fatal:true});
    let text = '', length = 0;
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) return parse(text + decoder.decode());
        length += value.length;
        if (length > 128) throw Error('Invalid length');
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
    async function schedule() {
      const {exitZone} = await local.get('exitZone');
      if (!selection(exitZone)) return api.alarms.clear(alarm);
      await api.alarms.create(alarm, {periodInMinutes: 5});
    }
    async function probe(token) {
      await writes;
      const {exitZone: saved} = await local.get('exitZone');
      const selected = selection(saved);
      if (!selected || token !== generation) return false;
      const request = new AbortController();
      controller = request;
      const timeout = setTimeout(() => request.abort(), 8000);
      let zone;
      try {
        if (await api.permissions.contains({origins: selected.origins}) && token === generation) {
          zone = await lookup(selected.url, request.signal);
        }
      } catch { /* Retain the most recent successful zone, never a native fallback. */ }
      finally { clearTimeout(timeout); }
      const changed = await serialize(async () => {
        if (token !== generation) return false;
        const next = zone ? {...saved, zone, checked: Date.now(), failed:false} : {...saved, failed:true};
        if (zone || !saved.failed) await local.set({exitZone: next});
        return zone && zone !== saved.zone;
      });
      if (changed) {
        try {
          await refresh();
        } catch (error) {
          // A script update can fail even after a valid service response.
          // Do not report this zone as applied or skip retrying it next time.
          await serialize(async () => {
            if (token === generation) await local.set({exitZone: {...saved, failed:true}});
          });
          throw error;
        }
      }
      return token === generation && Boolean(zone);
    }
    function check() {
      if (flight) return flight;
      const token = generation;
      flight = probe(token).finally(() => {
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
          const {exitZone: old} = await local.get('exitZone');
          const {url, group} = selected;
          if (!await api.permissions.contains({origins: selected.origins})) throw Error('Permission missing');
          await local.set({exitZone: old?.url === url ? {...old, group} : {group, url}});
        }
        await schedule();
      });
      await refresh();
      return !selected || (token === generation && check());
    }
    const boot = () => serialize(schedule).then(check).catch(() => {});
    api.runtime.onStartup.addListener(boot);
    api.runtime.onInstalled.addListener(boot);
    api.alarms.onAlarm.addListener(event => {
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

  return Object.freeze({standard, endpoint, zones, selection, effective, parse, start});
})();
