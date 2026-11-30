import { client } from "@kaneo/libs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { InferRequestType, InferResponseType } from "hono/client";
import { type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import type { HeaderPathItem } from "@/components/common/header-path";
import OrganizationLayout from "@/components/common/organization-layout";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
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
import { ensureWorkStrings } from "@/lib/i18n";
import { DigestView } from "./digest-view";
import { InitiativeView } from "./initiative-view";
import { InitiativesView } from "./initiatives-view";
import { detailRoute, listRoute } from "./work-routes";

// Pull the Work strings as early as possible; the routes also wait on them.
void ensureWorkStrings();

const api = client.initiative;
const detailApi = api[":id"];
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
        {/* the approved pages fill the frame with 32px of air, not a centred column */}
        <div className="w-full space-y-4 p-4 sm:p-8">{children}</div>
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
  const write = useWrite(organizationId);
  const rows = list.data;
  return (
    <Surface
      title={t("work:initiatives")}
      path={path({ label: t("work:initiatives") })}
    >
      {unresolved || list.isError || !rows ? (
        <LoadState
          error={unresolved || list.isError}
          retry={unresolved ? undefined : () => void list.refetch()}
        />
      ) : (
        <InitiativesView
          rows={rows}
          organizationSlug={organizationSlug}
          archived={archived}
          onToggleArchived={() => setArchived(!archived)}
          canCreate={canCreateProjects()}
          onCreate={() => setForm(true)}
          canUpdate={canCreateProjects()}
          onArchive={(row) =>
            write.mutate(() =>
              detailApi.$patch({
                param: { id: row.id },
                query: { organizationId },
                json: { archived: !row.archivedAt },
              }),
            )
          }
        />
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
      {unresolved || digest.isError || !data ? (
        <LoadState
          error={unresolved || digest.isError}
          retry={unresolved ? undefined : () => void digest.refetch()}
        />
      ) : (
        <DigestView
          rows={data.attention}
          updates={data.updates}
          organizationSlug={organizationSlug}
        />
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
    <Surface title={row.name} path={path({ label: row.name })}>
      <WriteError error={write.error} />
      <InitiativeView
        row={row}
        updates={row.updates.map((update) => ({
          kind: update.kind,
          id: update.resourceId,
          name: update.name,
          slug: update.slug,
          updateId: update.id,
          content: update.content,
          health: update.health,
          createdAt: update.createdAt,
          authorName: update.authorName,
        }))}
        resources={row.resources}
        organizationSlug={organizationSlug}
        can={{
          edit: canEdit,
          manage: canManage,
          removeProject: (project) =>
            canEditResource(project.viewerPrivilege ?? "none"),
        }}
        on={{
          edit: () => setAction("edit"),
          archive: () =>
            write.mutate(() =>
              detailApi.$patch({
                param,
                query,
                json: { archived: !row.archivedAt },
              }),
            ),
          includeProject: () => setAction("project"),
          removeProject: (project) =>
            write.mutate(() =>
              detailApi.projects[":projectId"].$delete({
                param: { ...param, projectId: project.id },
                query,
              }),
            ),
          addResource: () => setAction("resource"),
          publishUpdate: () => setAction("update"),
        }}
      />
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
