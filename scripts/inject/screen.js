(function applyScreen(value) {
  const [width, height] = value.split('x').map(Number);
  for (const [name, size] of Object.entries({width, height, availWidth: width, availHeight: height})) {
    const owner = Object.hasOwn(screen, name) ? screen : Object.getPrototypeOf(screen);
    if (Object.getOwnPropertyDescriptor(owner, name)?.configurable) {
      Object.defineProperty(owner, name, {get: () => size});
    }
  }
})
