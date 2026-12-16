export function env(name, fallback = '') {
  const value = process.env[name]
  return value === undefined || value === null || value === '' ? fallback : value
}

export function isDemo() {
  return /^(1|true|yes)$/i.test(env('DEMO_MODE'))
}

export function isProduction() {
  return env('NODE_ENV') === 'production'
}

export function boolEnv(name) {
  return /^(1|true|yes)$/i.test(env(name))
}

export function missingEnv(names) {
  return names.filter((name) => !env(name))
}
