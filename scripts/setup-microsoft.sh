#!/usr/bin/env bash
# Creates this agent's own app in the Microsoft 365 tenant the Azure CLI is signed in to, gives it
# the one permission it needs, and saves its login on this computer, outside the repo.
#
#   az login --tenant your-firm.onmicrosoft.com        (once, as a Global Administrator)
#   scripts/setup-microsoft.sh office@your-firm.example
#
# The app gets Microsoft Graph Mail.ReadWrite (application) and nothing else. It never gets
# Mail.Send, so the agent cannot send mail even by mistake. Mail.ReadWrite on its own reaches every
# mailbox in the tenant; docs/limit-to-one-mailbox.md shows how to limit it to one.
# Safe to run again: it reuses the app if one with the same name exists and replaces its secret.
set -euo pipefail

mailbox="${1:?usage: scripts/setup-microsoft.sh <mailbox address>}"
env_file="${ENV_FILE:-$HOME/.config/outlook-draft-agent/env.local}"
app_name="${APP_NAME:-Outlook Draft Agent}"
graph_app_id=00000003-0000-0000-c000-000000000000

umask 077
mkdir -p "$(dirname "$env_file")"
touch "$env_file"

# Replaces NAME's line in the env file. The value is never printed.
set_value() {
	local tmp
	tmp="$(mktemp)"
	grep -v "^$1=" "$env_file" >"$tmp" || true
	printf '%s=%s\n' "$1" "$2" >>"$tmp"
	mv "$tmp" "$env_file"
}

tenant_id="$(az account show --query tenantId -o tsv)"
echo "Tenant: $(az account show --query tenantDefaultDomain -o tsv)"

app_id="$(az ad app list --display-name "$app_name" --query "[0].appId" -o tsv)"
if [ -z "$app_id" ]; then
	app_id="$(az ad app create --display-name "$app_name" --sign-in-audience AzureADMyOrg --query appId -o tsv)"
	echo "Created app \"$app_name\"."
else
	echo "Reusing app \"$app_name\"."
fi
sp_id="$(az ad sp show --id "$app_id" --query id -o tsv 2>/dev/null || az ad sp create --id "$app_id" --query id -o tsv)"
graph_sp_id="$(az ad sp show --id "$graph_app_id" --query id -o tsv)"
role_id="$(az ad sp show --id "$graph_app_id" --query "appRoles[?value=='Mail.ReadWrite'].id | [0]" -o tsv)"

az ad app permission add --id "$app_id" --api "$graph_app_id" --api-permissions "$role_id=Role" --only-show-errors
# Admin consent, granted directly: the consent button alone has not always recorded it.
if ! az rest --method post --only-show-errors \
	--url "https://graph.microsoft.com/v1.0/servicePrincipals/$graph_sp_id/appRoleAssignedTo" \
	--headers "Content-Type=application/json" \
	--body "{\"principalId\":\"$sp_id\",\"resourceId\":\"$graph_sp_id\",\"appRoleId\":\"$role_id\"}" >/dev/null 2>&1; then
	granted="$(az rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals/$sp_id/appRoleAssignments" \
		--query "length(value[?appRoleId=='$role_id'])" -o tsv)"
	if [ "$granted" != "1" ]; then
		echo "Could not grant Mail.ReadWrite. Sign in with az login as a Global Administrator and run this again." >&2
		exit 1
	fi
fi

secret="$(az ad app credential reset --id "$app_id" --display-name "outlook-draft-agent" --years 1 \
	--query password -o tsv --only-show-errors)"
set_value MS_TENANT_ID "$tenant_id"
set_value MS_CLIENT_ID "$app_id"
set_value MS_CLIENT_SECRET "$secret"
set_value MAILBOX "$mailbox"
unset secret

echo "Done. \"$app_name\" has Mail.ReadWrite and no Mail.Send."
echo "Its login is saved in $env_file (the secret is not shown and expires in one year)."
