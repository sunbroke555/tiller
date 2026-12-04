import { usePermissions } from '@/api/permissions'
import { usePveFeature } from '@/api/pve-features'
import { needsPasswordConfirmation } from '@/api/shell'
import { usePveIdentity } from '@/api/instances'

/**
 * What the logged-in user may do here. The official UI checks the ticket's
 * caps.access['User.Modify'] ("somewhere under /access"); the API checks
 * User.Modify on the user's groups, Group.Allocate on /access/groups.
 */
export function useAccess() {
  const perms = usePermissions()
  const self = usePveIdentity() ?? ''
  return {
    self,
    userModify: perms.can({ privs: 'User.Modify', path: '/access', anywhere: true }),
    groupAllocate: perms.can({ privs: 'Group.Allocate', path: '/access/groups', anywhere: true }),
    /** Everyone but root@pam confirms password and TFA changes with their own password. */
    confirmPassword: needsPasswordConfirmation(self),
    /** root@pam (its config, tokens, TFA lock) can only be changed by root@pam itself; not on older PVE. */
    rootPamOnly: usePveFeature('rootPamOnly') !== 'unsupported',
  }
}
