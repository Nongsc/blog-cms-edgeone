export class StoreError extends Error {
  constructor(code, message, cause) {
    super(message)
    this.name = 'StoreError'
    this.code = code || 'STORE_ERROR'
    this.cause = cause
  }
}
