const byte = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const ipv4 = `${byte}(?:\\.${byte}){3}`
const ipv4Pattern = new RegExp(`^${ipv4}$`)

const isGroup = (text: string) => /^[\da-f]{1,4}$/i.test(text)

const countGroups = (text: string) => {
  const groups = text === '' ? [] : text.split(':')
  // An IPv4 address at the end takes the place of two groups.
  const hasIpv4 = groups.length > 0 && ipv4Pattern.test(groups[groups.length - 1])
  const hexGroups = hasIpv4 ? groups.slice(0, -1) : groups
  return hexGroups.every(isGroup) ? hexGroups.length + (hasIpv4 ? 2 : 0) : Number.NaN
}

export const isIPv4 = (input: unknown) => ipv4Pattern.test(String(input))

export const isIPv6 = (input: unknown) => {
  const [address, ...zones] = String(input).split('%')
  if (zones.length > 1 || zones.some((zone) => !/^[\da-z.:-]+$/i.test(zone))) return false
  const parts = address.split('::')
  if (parts.length === 1) return countGroups(address) === 8
  // Only the end of an address can be an IPv4 address.
  return (
    parts.length === 2 &&
    !parts[0].includes('.') &&
    countGroups(parts[0]) + countGroups(parts[1]) < 8
  )
}

export const isIP = (input: unknown) => (isIPv4(input) ? 4 : isIPv6(input) ? 6 : 0)
