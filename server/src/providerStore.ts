import { getProviderOrder as getEnvironmentProviders, type ProviderConfig } from "./config.js";

// Provider credentials are managed only through the backend host's private
// environment variables. The Admin panel has no API-key editing or reveal API.
export function getActiveProviders():ProviderConfig[]{
  return getEnvironmentProviders();
}
