export function positiveIntegerFromEnvironment(name: string, fallback: number): number {
  const configuredValue = Number(process.env[name]);
  return Number.isInteger(configuredValue) && configuredValue > 0 ? configuredValue : fallback;
}
