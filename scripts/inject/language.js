(function applyLanguage(language) {
  if (typeof language !== 'string' || !language) return;
  // Expose the same single preference sent in Accept-Language, without the
  // remaining native fallback list. Navigator.languages is a frozen array.
  const languages = Object.freeze([language]);
  for (const [key, value] of Object.entries({language, languages})) {
    const owner = Object.hasOwn(navigator, key) ? navigator : Object.getPrototypeOf(navigator);
    if (owner && Object.getOwnPropertyDescriptor(owner, key)?.configurable) {
      Reflect.defineProperty(owner, key, {get: () => value});
    }
  }
})
