import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'

import {
  NO_TOKEN_POLICY,
  accessKeys,
  createToken,
  fetchTokenPolicy,
  updateToken,
  useUsers,
  type TokenPolicy,
  type TokenSecret,
} from '@/api/access-users'
import { usePveFeature } from '@/api/pve-features'
import { FieldInput, FormDialog, FormField, FormRow, NumberInput, SwitchField } from '@/components/form'
import { ResponsiveDialog } from '@/components/ResponsiveDialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { CopyButton } from '@/features/account/TfaDialogs'
import { formatDuration } from '@/lib/format'

import {
  createTokenParams,
  emptyTokenForm,
  rootPamBlocked,
  tokenExpiryErrors,
  tokenFormFrom,
  tokenIdError,
  tokenRules,
  updateTokenParams,
  type TokenForm,
  type TokenRow,
} from './model'
import { ExpireField, UserSelect } from './ui'
import { useAccess } from './useAccess'

/** Add (token null) or edit an API token (PVE.dc.TokenEdit). */
export function TokenEditDialog({
  token,
  userid,
  open,
  onOpenChange,
  onSecret,
}: {
  token: TokenRow | null
  /** Owner preset for a new token (the user page); otherwise the logged-in user. */
  userid?: string
  open: boolean
  onOpenChange: (o: boolean) => void
  onSecret: (s: TokenSecret) => void
}) {
  const create = token === null
  const { self, userModify, rootPamOnly } = useAccess()
  const queryClient = useQueryClient()
  const policySupport = usePveFeature('tokenPolicy')
  // Only admins may pick another owner.
  const users = useUsers()
  const [form, setForm] = useState<TokenForm>(emptyTokenForm(''))
  const [initial, setInitial] = useState<TokenForm | null>(null)
  // The policy as read when the dialog opened, and that moment (the maximum date must not drift).
  const [policy, setPolicy] = useState<{ policy: TokenPolicy; at: number } | null>(null)

  useEffect(() => {
    if (!open) {
      setPolicy(null)
      setInitial(null)
      return
    }
    let live = true
    // Read the policy fresh before filling the form, like the official editor.
    const load = policySupport === 'unsupported' ? Promise.resolve(NO_TOKEN_POLICY) : fetchTokenPolicy(queryClient)
    void load.then((p) => {
      if (!live) return
      const at = Date.now()
      const f = token ? tokenFormFrom(token) : emptyTokenForm(userid ?? self)
      if (!token) {
        const r = tokenRules(p, { create: true, nowMs: at })
        if (r.prefillDate) f.expire = r.prefillDate
        if (r.lockPrivsep) f.privsep = true
      }
      setPolicy({ policy: p, at })
      setForm(f)
      setInitial(f)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const rules = tokenRules(policy?.policy ?? NO_TOKEN_POLICY, {
    create,
    originalExpire: token?.expire,
    originalPrivsep: token ? token.privsep !== 0 : undefined,
    regenerate: form.regenerate,
    nowMs: policy?.at,
  })
  const set = <K extends keyof TokenForm>(k: K, v: TokenForm[K]) => setForm((f) => ({ ...f, [k]: v }))
  const idErr = tokenIdError(form.tokenid)
  const expiryErr = tokenExpiryErrors(form, rules)
  const loaded = initial !== null && policy !== null
  const changes = !create && initial ? updateTokenParams(initial, form, rules) : null
  const ready =
    loaded && !expiryErr.expire && !expiryErr.lifetime && (create ? !!form.userid && form.tokenid.length >= 2 && !idErr : changes !== null)
  const owners = (userModify ? (users.data ?? []).map((u) => u.userid).sort() : [self]).filter((u) => !rootPamBlocked(u, self, rootPamOnly))
  const expireHint = rules.expiryRequired
    ? `令牌策略要求过期时间${rules.maxDate ? `，最晚 ${rules.maxDate}` : ''}`
    : rules.maxDate
      ? `最晚 ${rules.maxDate}；用户过期时令牌也会失效`
      : '留空表示永不过期；用户过期时令牌也会失效'

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={token ? `编辑令牌 ${token.id}` : '新建 API 令牌'}
      submitLabel={create ? '创建' : form.regenerate ? '保存并重新生成' : '保存'}
      submitDisabled={!ready}
      onSubmit={async () => {
        if (!token) {
          const res = await createToken(form.userid, form.tokenid, createTokenParams(form, rules))
          onSecret(res)
        } else {
          // Resolve a lifetime only now, so no validity time is lost while the dialog is open.
          const params = updateTokenParams(initial!, form, rules)
          if (params) {
            const res = await updateToken(token.userid, token.tokenid, params)
            if (params.regenerate && res?.value && res['full-tokenid']) onSecret({ value: res.value, 'full-tokenid': res['full-tokenid'] })
            else toast.success('已保存')
          }
        }
        void queryClient.invalidateQueries({ queryKey: accessKeys.all() })
      }}
    >
      {!loaded ? (
        <div className="grid gap-4" aria-busy="true" aria-label="正在读取令牌策略">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : (
        <>
          {create && (
            <FormRow>
              <FormField label="用户" name="userid" required>
                {userModify && !userid ? (
                  <UserSelect users={owners} value={form.userid} onChange={(v) => set('userid', v)} loading={users.isPending} />
                ) : (
                  <FieldInput value={form.userid} readOnly disabled />
                )}
              </FormField>
              <FormField label="令牌 ID" name="tokenid" required error={idErr} hint="以字母开头，至少 2 个字符">
                <FieldInput
                  value={form.tokenid}
                  onChange={(e) => set('tokenid', e.target.value.trim())}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus
                />
              </FormField>
            </FormRow>
          )}
          <SwitchField
            label="权限分离"
            description={
              rules.lockPrivsep && form.privsep
                ? '令牌策略要求权限分离：令牌只拥有单独授予它的权限'
                : form.privsep
                  ? '令牌只拥有单独授予它的权限（推荐）'
                  : '令牌拥有所属用户的全部权限'
            }
            checked={form.privsep}
            disabled={rules.lockPrivsep && form.privsep}
            onCheckedChange={(v) => set('privsep', v)}
          />
          {(!rules.useLifetime || !create) && (
            <FormField
              label="过期时间"
              name="expire"
              required={rules.expiryRequired}
              error={expiryErr.expire}
              hint={rules.useLifetime ? '令牌策略的最长有效期不足一天，改用下面的有效期设置' : expireHint}
            >
              <ExpireField
                value={form.expire}
                onChange={(v) => set('expire', v)}
                max={rules.maxDate}
                allowNever={!rules.expiryRequired}
                disabled={rules.useLifetime}
              />
            </FormField>
          )}
          {rules.useLifetime && rules.lifetimeVisible && (
            <FormField
              label="有效期"
              name="token-lifetime"
              required={rules.lifetimeRequired}
              error={expiryErr.lifetime}
              hint={`从保存时算起，最多 ${rules.lifetimeMax} 秒（${formatDuration(rules.lifetimeMax)}）${create ? '' : '；留空保持不变'}`}
            >
              <NumberInput value={form.lifetime} onChange={(v) => set('lifetime', v)} min={1} max={rules.lifetimeMax} unit="秒" placeholder={create ? undefined : '不变'} />
            </FormField>
          )}
          {rules.offerRegenerate && (
            <SwitchField
              label="重新生成密钥"
              description={
                form.regenerate
                  ? '保存后当前密钥立即失效，并显示新密钥；这样可以延长过期时间'
                  : '令牌策略不允许延长过期时间，除非同时重新生成密钥'
              }
              checked={form.regenerate}
              onCheckedChange={(v) => set('regenerate', v)}
            />
          )}
          <FormField label="备注" name="comment">
            <FieldInput value={form.comment} onChange={(e) => set('comment', e.target.value)} />
          </FormField>
        </>
      )}
    </FormDialog>
  )
}

/** The token secret, shown exactly once after creating or regenerating (PVE.dc.TokenShow). */
export function TokenSecretDialog({ secret, open, onOpenChange }: { secret: TokenSecret | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title="令牌密钥"
      description="密钥只显示这一次，关闭后无法再查看。请现在复制并妥善保存。"
      footer={
        <Button className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
          我已保存
        </Button>
      }
    >
      {secret && (
        <div className="grid gap-4 pb-2">
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">令牌 ID</span>
            <code data-testid="token-id" className="rounded-lg bg-foreground/[0.05] px-3 py-2 font-mono text-[13px] break-all select-all paper:bg-secondary">
              {secret['full-tokenid']}
            </code>
          </div>
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">密钥</span>
            <code data-testid="token-secret" className="rounded-lg bg-foreground/[0.05] px-3 py-2 font-mono text-[13px] break-all select-all paper:bg-secondary">
              {secret.value}
            </code>
          </div>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={secret.value} label="复制密钥" />
            <CopyButton text={`PVEAPIToken=${secret['full-tokenid']}=${secret.value}`} label="复制 Authorization 头" />
          </div>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning-strong" aria-hidden />
            使用方式：请求头 Authorization: PVEAPIToken=&lt;令牌 ID&gt;=&lt;密钥&gt;
          </p>
        </div>
      )}
    </ResponsiveDialog>
  )
}
