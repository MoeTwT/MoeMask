(function applyCpu(value) {
  const name = 'hardwareConcurrency';
  const owner = Object.hasOwn(navigator, name) ? navigator : Object.getPrototypeOf(navigator);
  if (Object.getOwnPropertyDescriptor(owner, name)?.configurable) {
    const count = Number(value);
    Object.defineProperty(owner, name, {get: () => count});
  }
})
