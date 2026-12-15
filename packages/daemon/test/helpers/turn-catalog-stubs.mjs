/** @typedef {import("../../dist/skills/service.js").SkillService} SkillService */
/** @typedef {import("../../dist/channels/service.js").ChannelService} ChannelService */

/** @returns {SkillService} */
export function stubSkills() {
  return {
    listSkills: async () => [],
    listForAccount: async () => [],
  };
}

/** @returns {ChannelService} */
export function stubHaReadyChannels() {
  return {
    objects: { list: async () => [] },
    getChannelStatus: (id) => ({
      enabled: id === "homeassistant" || id === "mqtt",
    }),
    peekChannelConfig: async (id) =>
      id === "homeassistant"
        ? { baseUrl: "http://127.0.0.1:8123" }
        : { brokerUrl: "mqtt://127.0.0.1:1883" },
    peekChannelSecrets: (id) =>
      id === "homeassistant" ? { accessToken: "test-token" } : {},
  };
}

/** @returns {ChannelService} */
export function stubChannelsHaOff() {
  return {
    objects: { list: async () => [] },
    getChannelStatus: () => ({ enabled: false }),
    peekChannelConfig: async () => ({}),
    peekChannelSecrets: () => ({}),
  };
}