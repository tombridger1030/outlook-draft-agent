# Limit the agent to one mailbox

`scripts/setup-microsoft.sh` gives the agent's app Microsoft Graph **Mail.ReadWrite** as an
application permission. On its own, that permission reaches every mailbox in your Microsoft 365
tenant. The agent's code only ever touches the one mailbox in `MAILBOX`, but a real office should
also have Exchange enforce that, so a leaked app secret could not read anyone else's mail.

Exchange Online's "RBAC for Applications" does this. An Exchange administrator runs the following
once in PowerShell. Replace the three values in angle brackets: the app's client id
(`MS_CLIENT_ID`), the app's Enterprise Application object id (Entra admin centre, Enterprise
applications, Outlook Draft Agent, Object ID), and the mailbox address.

```powershell
Install-Module ExchangeOnlineManagement   # once per computer
Connect-ExchangeOnline

New-ServicePrincipal -AppId <client-id> -ObjectId <enterprise-app-object-id> -DisplayName "Outlook Draft Agent"
New-ManagementScope -Name "Outlook Draft Agent mailbox" -RecipientRestrictionFilter "PrimarySmtpAddress -eq '<office@your-firm.example>'"
New-ManagementRoleAssignment -App <client-id> -Role "Application Mail.ReadWrite" -CustomResourceScope "Outlook Draft Agent mailbox"

# Check: the first should say InScope True, the second (any other mailbox) InScope False.
Test-ServicePrincipalAuthorization -Identity <client-id> -Resource <office@your-firm.example>
Test-ServicePrincipalAuthorization -Identity <client-id> -Resource <someone.else@your-firm.example>
```

Then remove the tenant-wide grant, so only the scoped one is left: in the Entra admin centre, open
App registrations, Outlook Draft Agent, API permissions, and remove Mail.ReadWrite (or revoke admin
consent for it). Permissions granted in Entra add to the Exchange ones, so the tenant-wide grant
must go for the limit to hold.

Microsoft's guide: https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac

Status: written from Microsoft's documentation; not yet tried on our test tenant.
