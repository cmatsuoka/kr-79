# KR-79

A browser-based preset rhythm unit inspired by the KR-55, powered by
[libkrypton](https://github.com/cmatsuoka/libkrypton) compiled to WebAssembly.

## Run

```sh
npm install
npm run build:wasm
npm run dev
```

The wasm build fetches the pinned upstream libkrypton commit from
`https://github.com/cmatsuoka/libkrypton.git`. Use
`KRYPTON_SOURCE=/path/to/libkrypton` to build from a local checkout instead,
or override `KRYPTON_REPO` / `KRYPTON_COMMIT`. Emscripten (`emcc`) must be on
`PATH`.

```sh
npm run typecheck
npm run build
npm run dev:secure   # HTTPS, for LAN or phone use
```

