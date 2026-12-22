declare module "pako" {
  const pako: {
    inflateRaw(data: Uint8Array): Uint8Array
    ungzip(data: Uint8Array): Uint8Array
  }

  export default pako
}
