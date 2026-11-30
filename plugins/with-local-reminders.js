const { withEntitlementsPlist } = require('expo/config-plugins');

module.exports = function withLocalReminders(config) {
  return withEntitlementsPlist(config, config => {
    // Expo Notifications defaults to enabling APNs. F4 only uses local delivery.
    delete config.modResults['aps-environment'];
    return config;
  });
};
