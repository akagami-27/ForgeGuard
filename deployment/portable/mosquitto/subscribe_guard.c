/*
 * ForgeGuard subscription authorization for Mosquitto 2.x.
 *
 * The built-in acl_file controls publish/read delivery but does not provide a
 * separate SUBSCRIBE decision. This plugin denies subscription filters except
 * the bridge's exact Machine A telemetry filter. Publish and delivery checks
 * are deferred to the existing least-privilege acl_file.
 */
#include <string.h>

#include <mosquitto.h>
#include <mosquitto/broker.h>
#include <mosquitto/broker_plugin.h>

MOSQUITTO_PLUGIN_DECLARE_VERSION(5);

static mosquitto_plugin_id_t *plugin_id;

static int forgeguard_acl_check(int event, void *event_data, void *user_data)
{
	struct mosquitto_evt_acl_check *check = event_data;
	const char *username;

	(void)user_data;
	if (event != MOSQ_EVT_ACL_CHECK || check == NULL) {
		return MOSQ_ERR_UNKNOWN;
	}
	if (check->access != MOSQ_ACL_SUBSCRIBE) {
		return MOSQ_ERR_PLUGIN_DEFER;
	}

	username = mosquitto_client_username(check->client);
	if (username != NULL
			&& strcmp(username, "telemetry-bridge") == 0
			&& check->topic != NULL
			&& strcmp(check->topic, "devices/machine-a/telemetry") == 0) {
		return MOSQ_ERR_SUCCESS;
	}
	return MOSQ_ERR_ACL_DENIED;
}

int mosquitto_plugin_init(mosquitto_plugin_id_t *identifier,
		void **user_data, struct mosquitto_opt *options, int option_count)
{
	(void)user_data;
	(void)options;
	(void)option_count;
	plugin_id = identifier;
	return mosquitto_callback_register(plugin_id, MOSQ_EVT_ACL_CHECK,
			forgeguard_acl_check, NULL, NULL);
}

int mosquitto_plugin_cleanup(void *user_data,
		struct mosquitto_opt *options, int option_count)
{
	(void)user_data;
	(void)options;
	(void)option_count;
	return mosquitto_callback_unregister(plugin_id, MOSQ_EVT_ACL_CHECK,
			forgeguard_acl_check, NULL);
}
