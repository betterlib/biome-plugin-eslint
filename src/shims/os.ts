import { env } from './process'

// The `resolve` package calls this when it loads, and accepts an empty result.
export const homedir = () => env.HOME ?? ''
