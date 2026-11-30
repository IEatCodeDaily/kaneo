import { client } from "@kaneo/libs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { InferRequestType, InferResponseType } from "hono/client";
import { type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import type { HeaderPathItem } from "@/components/common/header-path";
import OrganizationLayout from "@/components/common/organization-layout";
import PageTitle from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardPanel, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { UserAvatar } from "@/components/user-avatar";
import { useDataTables } from "@/hooks/data-table/use-data-tables";
import useGetBoards from "@/hooks/queries/board/use-get-boards";
import useGetOrganizationMembers from "@/hooks/queries/organization-members/use-get-organization-members";
import useGetRepos from "@/hooks/queries/repo/use-get-repos";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import { authClient } from "@/lib/auth-client";

const api = client.initiative;
const detailApi = api[":id"];
const listRoute = "/dashboard/organization/$organizationSlug/initiatives";
const detailRoute =
  "/dashboard/organization/$organizationSlug/initiatives/$initiativeSlug";
const projectRoute =
  "/dashboard/organization/$organizationSlug/projects/$projectSlug";
type Detail = InferResponseType<typeof detailApi.$get, 200>;
type Fields = InferRequestType<typeof api.$post>["json"];
type Health = Detail["updates"][number]["health"];
type ResourceType = Detail["resources"][number]["resourceType"];
const canEditResource = (privilege?: string) =>
  privilege === "edit" || privilege === "manage";
const statusOptions = ["planned", "active", "completed", "canceled"] as const;
const healthOptions = ["on-track", "at-risk", "off-track"] as const;
const priorityOptions = [
  "no-priority",
  "low",
  "medium",
  "high",
  "urgent",
] as const;

class WorkReadError extends Error {
  constructor(readonly status: number) {
    super("Work request failed");
  }
}

const retryWorkRead = (failureCount: number, error: Error) =>
  failureCount < 2 && error instanceof WorkReadError && error.status >= 500;

async function read<T>(
  request: Promise<{ ok: boolean; status: number; json: () => Promise<T> }>,
) {
  const res = await request;
  if (!res.ok) throw new WorkReadError(res.status);
  return res.json();
}

function useWrite(organizationId: string) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (
      request: () => Promise<{
        ok: boolean;
        headers: Headers;
        text: () => Promise<string>;
      }>,
    ) =>
      request().then(async (response) => {
        if (!response.ok)
          throw new Error(
            response.headers?.get?.("content-type")?.startsWith("text/plain")
              ? await response.text()
              : "",
          );
      }),
    onSuccess: () =>
      cache.invalidateQueries({ queryKey: ["work", organizationId] }),
  });
}

function useWorkOrg(slug: string) {
  const { data, isPending } = authClient.useListOrganizations();
  const organization = data?.find(
    ({ id, slug: candidate }) =>
      id === slug || candidate.toLowerCase() === slug.toLowerCase(),
  );
  return { organization, unresolved: !isPending && !organization };
}

function Surface({
  title,
  actions,
  path,
  children,
}: {
  title: string;
  actions?: ReactNode;
  /** The open item's path for the page header; see HeaderPath. */
  path?: HeaderPathItem[];
  children: ReactNode;
}) {
  return (
    <>
      <PageTitle title={title} />
      <OrganizationLayout
        title={title}
        path={path}
        hideMobileUserFab
        headerActions={
          <>
            {actions}
            <div className="md:hidden">
              <UserAvatar />
            </div>
          </>
        }
      >
        <div className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:p-6">
          {children}
        </div>
      </OrganizationLayout>
    </>
  );
}

/** The open item's path for the page header: Context (a link to the list), then the names given, the last one open. */
function useWorkPath(organizationSlug: string) {
  const { t } = useTranslation();
  return (...names: HeaderPathItem[]) => [
    {
      label: t("work:context"),
      link: <Link to={listRoute} params={{ organizationSlug }} />,
    },
    ...names,
  ];
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
      </CardHeader>
      <CardPanel>{children}</CardPanel>
    </Card>
  );
}

function LoadState({ error, retry }: { error: boolean; retry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      className="space-y-2 text-sm text-muted-foreground"
      role={error ? "alert" : "status"}
    >
      <p>{t(`work:${error ? "unavailable" : "loading"}`)}</p>
      {error && retry && (
        <Button size="sm" variant="outline" onClick={retry}>
          {t("work:retry")}
        </Button>
      )}
    </div>
  );
}

function WriteError({ error }: { error: Error | null }) {
  const { t } = useTranslation();
  return (
    error && (
      <p className="text-sm text-destructive" role="alert">
        {error.message || t("work:failed")}
      </p>
    )
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="space-y-1">
      <span className="text-sm">{label}</span>
      <Select
        value={value}
        items={options}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function InitiativeForm({
  organizationId,
  current,
  ownerId,
  onClose,
  onSaved,
}: {
  organizationId: string;
  current?: Detail;
  ownerId: string;
  onClose: () => void;
  onSaved?: (slug: string) => void;
}) {
  const { t } = useTranslation();
  const { data: members = [] } = useGetOrganizationMembers({ organizationId });
  const { data: teams = [] } = useQuery({
    queryKey: ["work", organizationId, "teams"],
    queryFn: async () => {
      const { data, error } = await authClient.organization.listTeams({
        query: { organizationId },
      });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
  const [owner, setOwner] = useState(current?.ownerId ?? ownerId);
  const [team, setTeam] = useState(current?.leadTeamId ?? "");
  const [status, setStatus] = useState<(typeof statusOptions)[number]>(
    current?.status ?? "planned",
  );
  const [priority, setPriority] = useState<(typeof priorityOptions)[number]>(
    (current?.priority as (typeof priorityOptions)[number]) ?? "no-priority",
  );
  const write = useWrite(organizationId);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields: Fields = {
      organizationId,
      name: String(form.get("name")),
      objective: String(form.get("objective")),
      successCriteria: String(form.get("success")),
      ownerId: owner,
      leadTeamId: team || null,
      status,
      priority,
      targetDate: String(form.get("target")),
    };
    const slug = String(form.get("slug") ?? "")
      .trim()
      .toLowerCase();
    let savedSlug = slug;
    write.mutate(
      async () => {
        if (current)
          return detailApi.$patch({
            param: { id: current.id },
            query: { organizationId },
            json: { ...fields, slug: slug || undefined },
          });
        const response = await api.$post({ json: fields });
        if (response.ok) savedSlug = (await response.json()).slug;
        return response;
      },
      {
        onSuccess: () => {
          onClose();
          if (savedSlug) onSaved?.(savedSlug);
        },
      },
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{t(`work:${current ? "edit" : "new"}`)}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit}>
          <div className="grid gap-3">
            <label htmlFor="work-name" className="grid gap-1 text-sm">
              {t("work:name")}
              <Input
                id="work-name"
                name="name"
                defaultValue={current?.name}
                maxLength={255}
                required
              />
            </label>
            <label htmlFor="work-objective" className="grid gap-1 text-sm">
              {t("work:objective")}
              <Textarea
                id="work-objective"
                name="objective"
                defaultValue={current?.objective}
                maxLength={12000}
                required
              />
            </label>
            <label htmlFor="work-success" className="grid gap-1 text-sm">
              {t("work:success")}
              <Textarea
                id="work-success"
                name="success"
                defaultValue={current?.successCriteria}
                maxLength={12000}
                required
              />
            </label>
            <Choice
              label={t("work:owner")}
              value={owner}
              onChange={setOwner}
              options={members.map((m) => ({
                value: m.userId,
                label: m.user.name,
              }))}
            />
            <Choice
              label={t("work:team")}
              value={team}
              onChange={setTeam}
              options={[
                { value: "", label: t("work:none") },
                ...teams.map((row) => ({ value: row.id, label: row.name })),
              ]}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <Choice
                label={t("work:status")}
                value={status}
                onChange={setStatus}
                options={statusOptions.map((value) => ({
                  value,
                  label: t(`work:${value}`),
                }))}
              />
              <Choice
                label={t("work:priority")}
                value={priority}
                onChange={setPriority}
                options={priorityOptions.map((value) => ({
                  value,
                  label: t(`work:${value}`),
                }))}
              />
            </div>
            <label htmlFor="work-target" className="grid gap-1 text-sm">
              {t("work:target")}
              <Input
                type="date"
                id="work-target"
                name="target"
                required
                defaultValue={current?.targetDate ?? ""}
              />
            </label>
            {current && (
              <label htmlFor="work-slug" className="grid gap-1 text-sm">
                {t("work:slug")}
                <Input
                  id="work-slug"
                  name="slug"
                  defaultValue={current.slug}
                  maxLength={63}
                  pattern="[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*"
                  required
                />
              </label>
            )}
            <WriteError error={write.error} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {t("work:cancel")}
            </Button>
            <Button type="submit" loading={write.isPending} disabled={!owner}>
              {t("work:save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Initiatives({
  organizationSlug,
}: {
  organizationSlug: string;
}) {
  const { t } = useTranslation();
  const { organization, unresolved } = useWorkOrg(organizationSlug);
  const organizationId = organization?.id ?? "";
  const navigate = useNavigate();
  const { canCreateProjects } = useOrganizationPermission();
  const { data: session } = authClient.useSession();
  const [form, setForm] = useState(false);
  const [archived, setArchived] = useState(false);
  const path = useWorkPath(organizationSlug);
  const list = useQuery({
    queryKey: ["work", organizationId, "initiatives", archived],
    retry: retryWorkRead,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    enabled: !!organizationId,
    queryFn: () =>
      read(
        api.$get({
          query: {
            organizationId,
            includeArchived: archived ? "true" : "false",
          },
        }),
      ),
  });
  const action = organizationId && !list.isError && canCreateProjects() && (
    <Button size="sm" onClick={() => setForm(true)}>
      {t("work:new")}
    </Button>
  );
  return (
    <Surface
      title={t("work:initiatives")}
      actions={action}
      path={path({ label: t("work:initiatives") })}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("work:intro")}</p>
        <Button
          size="sm"
          variant="outline"
          aria-pressed={archived}
          onClick={() => setArchived(!archived)}
        >
          {t("work:showArchived")}
        </Button>
      </div>
      {unresolved || list.isError || !list.data ? (
        <LoadState
          error={unresolved || list.isError}
          retry={unresolved ? undefined : () => void list.refetch()}
        />
      ) : list.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("work:noInitiatives")}
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.data.map((row) => (
            <Card key={row.id}>
              <CardHeader>
                <CardTitle>
                  <Link
                    className="hover:underline"
                    to={detailRoute}
                    params={{ organizationSlug, initiativeSlug: row.slug }}
                  >
                    {row.name}
                  </Link>
                </CardTitle>
              </CardHeader>
              <CardPanel className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">
                    {t(`work:${row.archivedAt ? "archived" : row.status}`)}
                  </Badge>
                  <HealthBadge health={row.latestUpdate?.health} />
                </div>
                <p className="line-clamp-2 break-words text-sm text-muted-foreground">
                  {row.objective}
                </p>
                <p className="text-sm">
                  {t("work:completedCount", row.rollup)}
                </p>
              </CardPanel>
            </Card>
          ))}
        </div>
      )}
      {form && organizationId && (
        <InitiativeForm
          organizationId={organizationId}
          ownerId={session?.user.id ?? ""}
          onClose={() => setForm(false)}
          onSaved={(initiativeSlug) =>
            void navigate({
              to: detailRoute,
              params: { organizationSlug, initiativeSlug },
            })
          }
        />
      )}
    </Surface>
  );
}

function HealthBadge({ health }: { health?: string | null }) {
  const { t } = useTranslation();
  const value =
    health === "on-track" || health === "at-risk" || health === "off-track"
      ? health
      : "no-update";
  return (
    <Badge
      variant={
        value === "off-track"
          ? "destructive"
          : value === "no-update"
            ? "outline"
            : "secondary"
      }
    >
      {t(`work:${value}`)}
    </Badge>
  );
}

function UpdateText({
  content,
  createdAt,
  authorName,
}: {
  content: string;
  createdAt: string;
  authorName: string | null;
}) {
  const { t } = useTranslation();
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {authorName ?? t("work:unknown")} ·{" "}
        <time dateTime={createdAt}>
          {new Date(createdAt).toLocaleDateString()}
        </time>
      </p>
      <p className="whitespace-pre-wrap break-words text-sm">{content}</p>
    </>
  );
}

function WorkLink({
  kind,
  name,
  slug,
  organizationSlug,
}: {
  kind: "initiative" | "project";
  name: string;
  slug: string;
  organizationSlug: string;
}) {
  return kind === "initiative" ? (
    <Link
      className="break-words text-sm font-medium hover:underline"
      to={detailRoute}
      params={{ organizationSlug, initiativeSlug: slug }}
    >
      {name}
    </Link>
  ) : (
    <Link
      className="break-words text-sm font-medium hover:underline"
      to={projectRoute}
      params={{ organizationSlug, projectSlug: slug }}
    >
      {name}
    </Link>
  );
}

export function Digest({ organizationSlug }: { organizationSlug: string }) {
  const { t } = useTranslation();
  const { organization, unresolved } = useWorkOrg(organizationSlug);
  const organizationId = organization?.id ?? "";
  const path = useWorkPath(organizationSlug);
  const digest = useQuery({
    queryKey: ["work", organizationId, "digest"],
    retry: retryWorkRead,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 60_000,
    enabled: !!organizationId,
    queryFn: () => read(api.digest.$get({ query: { organizationId } })),
  });
  const data = digest.data;
  return (
    <Surface title={t("work:digest")} path={path({ label: t("work:digest") })}>
      <p className="text-sm text-muted-foreground">{t("work:weekly")}</p>
      {unresolved || digest.isError || !data ? (
        <LoadState
          error={unresolved || digest.isError}
          retry={unresolved ? undefined : () => void digest.refetch()}
        />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Section title={t("work:attention")}>
            {data.attention.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("work:noAttention")}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {data.attention.map((row) => (
                  <li key={`${row.kind}:${row.id}`} className="space-y-2 py-2">
                    <WorkLink {...row} organizationSlug={organizationSlug} />
                    <div className="flex flex-wrap gap-1">
                      {row.reasons.map((reason) => (
                        <Badge
                          key={reason}
                          variant={
                            reason === "off-track" || reason === "overdue"
                              ? "destructive"
                              : "outline"
                          }
                        >
                          {t(`work:${reason}`)}
                        </Badge>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title={t("work:recent")}>
            {data.updates.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("work:noRecent")}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {data.updates.map((row) => (
                  <li
                    className="space-y-2 py-2"
                    key={`${row.kind}:${row.updateId}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <WorkLink {...row} organizationSlug={organizationSlug} />
                      <HealthBadge health={row.health} />
                    </div>
                    <UpdateText {...row} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      )}
    </Surface>
  );
}

function InitiativeActions({
  row,
  organizationId,
  action,
  close,
}: {
  row: Detail;
  organizationId: string;
  action: "project" | "resource" | "update";
  close: () => void;
}) {
  const { t } = useTranslation();
  const query = { organizationId };
  const param = { id: row.id };
  const [selected, setSelected] = useState("");
  const [resourceType, setResourceType] = useState<ResourceType>("board");
  const [relationship, setRelationship] = useState<"context" | "supporting">(
    "context",
  );
  const [health, setHealth] = useState<Health>("on-track");
  const write = useWrite(organizationId);
  const projects = useQuery({
    queryKey: ["work", organizationId, "eligible-projects", row.id],
    enabled: action === "project",
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: retryWorkRead,
    queryFn: () => read(detailApi["eligible-projects"].$get({ param, query })),
  });
  const { data: boards = [] } = useGetBoards({
    organizationId:
      action === "resource" && resourceType === "board" ? organizationId : "",
  });
  const { data: repos = [] } = useGetRepos({
    organizationId,
    enabled: action === "resource" && resourceType === "repo",
  });
  const { data: tables = [] } = useDataTables(
    organizationId,
    action === "resource" && resourceType === "table",
  );
  const candidates =
    action === "project"
      ? projects.isError
        ? []
        : (projects.data ?? [])
      : (resourceType === "board"
          ? boards
          : resourceType === "repo"
            ? repos
            : tables
        ).filter(
          (r) =>
            !row.resources.some(
              (item) =>
                item.resourceType === resourceType && item.resourceId === r.id,
            ),
        );
  const canSubmit =
    action === "update" || candidates.some(({ id }) => id === selected);
  const title = t(
    action === "project"
      ? "work:addProject"
      : action === "resource"
        ? "work:addResource"
        : "work:publish",
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    const form = new FormData(event.currentTarget);
    const request = () =>
      action === "project"
        ? detailApi.projects.$put({
            param,
            query,
            json: { projectId: selected },
          })
        : action === "resource"
          ? detailApi.resources.$post({
              param,
              query,
              json: {
                resourceType,
                resourceId: selected,
                relationship,
                note: String(form.get("note") ?? "") || null,
              },
            })
          : detailApi.updates.$post({
              param,
              query,
              json: { health, content: String(form.get("content")) },
            });
    write.mutate(request, { onSuccess: close });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit}>
          <div className="grid gap-3">
            {action === "resource" && (
              <>
                <p className="text-sm text-muted-foreground">
                  {t("work:linkHint")}
                </p>
                <Choice
                  label={t("work:resources")}
                  value={resourceType}
                  onChange={(type) => {
                    setResourceType(type);
                    setSelected("");
                  }}
                  options={(["board", "repo", "table"] as const).map(
                    (value) => ({ value, label: t(`work:${value}`) }),
                  )}
                />
              </>
            )}
            {action !== "update" && (
              <Choice
                label={t(
                  `work:${action === "project" ? "projects" : resourceType}`,
                )}
                value={selected}
                onChange={setSelected}
                options={[
                  { value: "", label: t("work:choose") },
                  ...candidates.map((item) => ({
                    value: item.id,
                    label: item.name,
                  })),
                ]}
              />
            )}
            {action === "resource" && (
              <>
                <Choice
                  label={t("work:relationship")}
                  value={relationship}
                  onChange={setRelationship}
                  options={(["context", "supporting"] as const).map(
                    (value) => ({ value, label: t(`work:${value}`) }),
                  )}
                />
                <label htmlFor="work-note" className="grid gap-1 text-sm">
                  {t("work:note")}
                  <Input id="work-note" name="note" maxLength={2000} />
                </label>
              </>
            )}
            {action === "update" && (
              <>
                <Choice
                  label={t("work:health")}
                  value={health}
                  onChange={setHealth}
                  options={healthOptions.map((value) => ({
                    value,
                    label: t(`work:${value}`),
                  }))}
                />
                <label htmlFor="work-content" className="grid gap-1 text-sm">
                  {t("work:content")}
                  <Textarea
                    id="work-content"
                    name="content"
                    required
                    maxLength={20000}
                  />
                </label>
              </>
            )}
            <WriteError error={write.error} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              {t("work:cancel")}
            </Button>
            <Button
              type="submit"
              loading={write.isPending}
              disabled={!canSubmit}
            >
              {t("work:save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Initiative({
  organizationSlug,
  initiativeSlug,
}: {
  organizationSlug: string;
  initiativeSlug: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { organization, unresolved } = useWorkOrg(organizationSlug);
  const organizationId = organization?.id ?? "";
  const path = useWorkPath(organizationSlug);
  const { data: session } = authClient.useSession();
  const { canUpdateProjects } = useOrganizationPermission();
  const [action, setAction] = useState<
    "edit" | "project" | "resource" | "update" | null
  >(null);
  const query = { organizationId };
  const detail = useQuery({
    queryKey: ["work", organizationId, "initiative", initiativeSlug],
    retry: retryWorkRead,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    enabled: !!organizationId,
    queryFn: () =>
      read(
        api.resolve[":slug"].$get({ param: { slug: initiativeSlug }, query }),
      ),
  });
  const write = useWrite(organizationId);
  const row = detail.data;
  if (unresolved || detail.isError || !row)
    return (
      <Surface
        title={t("work:initiatives")}
        path={path({ label: t("work:initiatives") })}
      >
        <LoadState
          error={unresolved || detail.isError}
          retry={unresolved ? undefined : () => void detail.refetch()}
        />
      </Surface>
    );
  const param = { id: row.id };
  const mayUpdate = canUpdateProjects();
  const canManage = mayUpdate && row.viewerPrivilege === "manage";
  const canEdit =
    mayUpdate && !row.archivedAt && canEditResource(row.viewerPrivilege);
  return (
    <Surface
      title={row.name}
      path={path({ label: row.name })}
      actions={
        canEdit && (
          <Button size="sm" variant="outline" onClick={() => setAction("edit")}>
            {t("work:edit")}
          </Button>
        )
      }
    >
      <Link
        className="text-sm text-muted-foreground hover:underline"
        to={listRoute}
        params={{ organizationSlug }}
      >
        {t("work:initiatives")}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="break-words text-xl font-semibold">{row.name}</h1>
        <Badge variant="outline">
          {t(`work:${row.archivedAt ? "archived" : row.status}`)}
        </Badge>
        <HealthBadge health={row.latestUpdate?.health} />
      </div>
      <WriteError error={write.error} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Section title={t("work:objective")}>
          <div className="space-y-3 text-sm">
            <p className="whitespace-pre-wrap break-words">{row.objective}</p>
            <h3 className="font-medium">{t("work:success")}</h3>
            <p className="whitespace-pre-wrap break-words">
              {row.successCriteria}
            </p>
          </div>
        </Section>
        <Section title={t("work:details")}>
          <div className="space-y-2 text-sm">
            <p>
              {t("work:owner")}: {row.ownerName ?? t("work:none")}
            </p>
            <p>
              {t("work:target")}: {row.targetDate || t("work:none")}
            </p>
            <p>
              {t("work:updated")}:{" "}
              {row.latestUpdate
                ? new Date(row.latestUpdate.createdAt).toLocaleDateString()
                : t("work:no-update")}
            </p>
            {canManage && (
              <Button
                size="sm"
                variant="outline"
                loading={write.isPending}
                onClick={() =>
                  write.mutate(() =>
                    detailApi.$patch({
                      param,
                      query,
                      json: { archived: !row.archivedAt },
                    }),
                  )
                }
              >
                {t(`work:${row.archivedAt ? "restore" : "archive"}`)}
              </Button>
            )}
          </div>
        </Section>
      </div>
      <Section title={t("work:projects")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">
            {t("work:completedCount", row.rollup)} ·{" "}
            {t("work:atRiskCount", { count: row.rollup.atRisk })}
          </p>
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setAction("project")}
            >
              {t("work:addProject")}
            </Button>
          )}
        </div>
        {row.projects.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("work:noProjects")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {row.projects.map((project) => (
              <li
                className="flex flex-wrap items-center gap-2 py-2"
                key={project.id}
              >
                <WorkLink
                  {...project}
                  kind="project"
                  organizationSlug={organizationSlug}
                />
                <HealthBadge health={project.health} />
                {canEdit && canEditResource(project.viewerPrivilege) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    disabled={write.isPending}
                    onClick={() =>
                      write.mutate(() =>
                        detailApi.projects[":projectId"].$delete({
                          param: { ...param, projectId: project.id },
                          query,
                        }),
                      )
                    }
                  >
                    {t("work:remove")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t("work:resources")}>
        <p className="text-sm text-muted-foreground">{t("work:linkHint")}</p>
        {canEdit && (
          <Button
            className="mt-2"
            size="sm"
            variant="outline"
            onClick={() => setAction("resource")}
          >
            {t("work:addResource")}
          </Button>
        )}
        {row.resources.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("work:noResources")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {row.resources.map((resource) => (
              <li
                className="flex flex-wrap items-center gap-2 py-2"
                key={resource.id}
              >
                <ResourceLink
                  resource={resource}
                  organizationSlug={organizationSlug}
                />
                <Badge variant="outline">
                  {t(`work:${resource.relationship}`)}
                </Badge>
                {resource.note && (
                  <span className="break-words text-sm text-muted-foreground">
                    {resource.note}
                  </span>
                )}
                {canEdit && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    disabled={write.isPending}
                    onClick={() =>
                      write.mutate(() =>
                        detailApi.resources[":linkId"].$delete({
                          param: { ...param, linkId: resource.id },
                          query,
                        }),
                      )
                    }
                  >
                    {t("work:remove")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t("work:recent")}>
        {canEdit && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAction("update")}
          >
            {t("work:publish")}
          </Button>
        )}
        {!row.updates.length ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("work:noUpdates")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {row.updates.map((update) => (
              <li className="space-y-2 py-2" key={update.id}>
                <HealthBadge health={update.health} />
                <UpdateText {...update} />
              </li>
            ))}
          </ul>
        )}
      </Section>
      {canEdit && action === "edit" ? (
        <InitiativeForm
          current={row}
          ownerId={session?.user.id ?? ""}
          organizationId={organizationId}
          onClose={() => setAction(null)}
          onSaved={(slug) => {
            if (slug !== initiativeSlug)
              void navigate({
                to: detailRoute,
                params: { organizationSlug, initiativeSlug: slug },
                replace: true,
              });
          }}
        />
      ) : (
        canEdit &&
        action &&
        action !== "edit" && (
          <InitiativeActions
            row={row}
            organizationId={organizationId}
            action={action}
            close={() => setAction(null)}
          />
        )
      )}
    </Surface>
  );
}

function ResourceLink({
  resource,
  organizationSlug,
}: {
  resource: Detail["resources"][number];
  organizationSlug: string;
}) {
  const className = "break-words text-sm font-medium hover:underline";
  const slug = resource.slug ?? resource.resourceId;
  if (resource.resourceType === "board")
    return (
      <Link
        className={className}
        to="/dashboard/organization/$organizationSlug/board/$boardSlug"
        params={{ organizationSlug, boardSlug: slug }}
      >
        {resource.name}
      </Link>
    );
  if (resource.resourceType === "repo")
    return (
      <Link
        className={className}
        to="/dashboard/organization/$organizationSlug/repo/$repoId"
        params={{ organizationSlug, repoId: slug }}
      >
        {resource.name}
      </Link>
    );
  return (
    <Link
      className={className}
      to="/dashboard/organization/$organizationSlug/table/$tableId"
      params={{ organizationSlug, tableId: slug }}
    >
      {resource.name}
    </Link>
  );
}
