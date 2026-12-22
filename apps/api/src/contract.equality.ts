// Generated. An error here means contract.ts is out of date. From the workspace root run:
//   bun apps/api/scripts/snapshot-contract.ts
import type { Api, ClientResponse as NewResponse, InferRequestType, InferResponseType, JSONValue } from "./contract";
import type { AppType } from "./index";
import type { hc, ClientResponse, InferRequestType as OldReq, InferResponseType as OldRes } from "hono/client";

type Old = ReturnType<typeof hc<AppType>>;
type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type NewFace<R> = R extends NewResponse<infer Body, infer S, infer F> ? [S, F, R["ok"], Body] : never;
type Face<R> = R extends ClientResponse<infer Body, infer S, infer F> ? [S, F, R["ok"], Body] : never;
type Method = (...args: never[]) => unknown;
type Whole<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
type Same<A extends Method, B extends Method> = Whole<Awaited<ReturnType<A>>, Awaited<ReturnType<B>>> extends true ? Equal<
 [InferRequestType<A>, InferResponseType<A>, InferResponseType<A, 200>, InferResponseType<A, 404>, NewFace<Awaited<ReturnType<A>>>, [] extends Parameters<A> ? true : false],
 [OldReq<B>, OldRes<B>, OldRes<B, 200>, OldRes<B, 404>, Face<Awaited<ReturnType<B>>>, [] extends Parameters<B> ? true : false]
> : false;

type Tasks = Api["task"]["tasks"][":boardId"]["$get"];
type Metadata = InferResponseType<Tasks, 200>["data"]["columns"][number]["tasks"][number]["externalLinks"][number]["metadata"];
export type Cases = [
 Assert<Equal<Metadata, Record<string, JSONValue> | null>>,
 Assert<Equal<"json" extends keyof InferRequestType<Api["initiative"][":id"]["$patch"]> ? true : false, true>>,
 Assert<Equal<[{param:{boardId:string}}] extends Parameters<Tasks> ? true : false, true>>,
 Assert<Equal<[{}] extends Parameters<Tasks> ? true : false, false>>,
];
export type Parity = [
// DELETE /activity/comment
Assert<Same<Api["activity"]["comment"]["$delete"], Old["activity"]["comment"]["$delete"]>>,
// DELETE /board/:id
Assert<Same<Api["board"][":id"]["$delete"], Old["board"][":id"]["$delete"]>>,
// DELETE /column/:id
Assert<Same<Api["column"][":id"]["$delete"], Old["column"][":id"]["$delete"]>>,
// DELETE /external-link/:id
Assert<Same<Api["external-link"][":id"]["$delete"], Old["external-link"][":id"]["$delete"]>>,
// DELETE /gitea-integration/board/:boardId
Assert<Same<Api["gitea-integration"]["board"][":boardId"]["$delete"], Old["gitea-integration"]["board"][":boardId"]["$delete"]>>,
// DELETE /github-integration/board/:boardId
Assert<Same<Api["github-integration"]["board"][":boardId"]["$delete"], Old["github-integration"]["board"][":boardId"]["$delete"]>>,
// DELETE /initiative/:id/projects/:projectId
Assert<Same<Api["initiative"][":id"]["projects"][":projectId"]["$delete"], Old["initiative"][":id"]["projects"][":projectId"]["$delete"]>>,
// DELETE /label/:id
Assert<Same<Api["label"][":id"]["$delete"], Old["label"][":id"]["$delete"]>>,
// DELETE /milestone/board/:boardId/:id
Assert<Same<Api["milestone"]["board"][":boardId"][":id"]["$delete"], Old["milestone"]["board"][":boardId"][":id"]["$delete"]>>,
// DELETE /notification/clear-all
Assert<Same<Api["notification"]["clear-all"]["$delete"], Old["notification"]["clear-all"]["$delete"]>>,
// DELETE /organization/:organizationId/avatar
Assert<Same<Api["organization"][":organizationId"]["avatar"]["$delete"], Old["organization"][":organizationId"]["avatar"]["$delete"]>>,
// DELETE /project/:id/milestones/:milestoneId
Assert<Same<Api["project"][":id"]["milestones"][":milestoneId"]["$delete"], Old["project"][":id"]["milestones"][":milestoneId"]["$delete"]>>,
// DELETE /project/:id/resources/:linkId
Assert<Same<Api["project"][":id"]["resources"][":linkId"]["$delete"], Old["project"][":id"]["resources"][":linkId"]["$delete"]>>,
// DELETE /project/:id/tickets/:taskId
Assert<Same<Api["project"][":id"]["tickets"][":taskId"]["$delete"], Old["project"][":id"]["tickets"][":taskId"]["$delete"]>>,
// DELETE /project/:id/updates/:updateId
Assert<Same<Api["project"][":id"]["updates"][":updateId"]["$delete"], Old["project"][":id"]["updates"][":updateId"]["$delete"]>>,
// DELETE /task-relation/:id
Assert<Same<Api["task-relation"][":id"]["$delete"], Old["task-relation"][":id"]["$delete"]>>,
// DELETE /task/:id
Assert<Same<Api["task"][":id"]["$delete"], Old["task"][":id"]["$delete"]>>,
// DELETE /task/trash/:id
Assert<Same<Api["task"]["trash"][":id"]["$delete"], Old["task"]["trash"][":id"]["$delete"]>>,
// DELETE /team/:teamId/avatar
Assert<Same<Api["team"][":teamId"]["avatar"]["$delete"], Old["team"][":teamId"]["avatar"]["$delete"]>>,
// DELETE /user/avatar
Assert<Same<Api["user"]["avatar"]["$delete"], Old["user"]["avatar"]["$delete"]>>,
// DELETE /workflow-rule/:id
Assert<Same<Api["workflow-rule"][":id"]["$delete"], Old["workflow-rule"][":id"]["$delete"]>>,
// GET /activity/:taskId
Assert<Same<Api["activity"][":taskId"]["$get"], Old["activity"][":taskId"]["$get"]>>,
// GET /board
Assert<Same<Api["board"]["$get"], Old["board"]["$get"]>>,
// GET /board/:id
Assert<Same<Api["board"][":id"]["$get"], Old["board"][":id"]["$get"]>>,
// GET /column/:boardId
Assert<Same<Api["column"][":boardId"]["$get"], Old["column"][":boardId"]["$get"]>>,
// GET /config
Assert<Same<Api["config"]["$get"], Old["config"]["$get"]>>,
// GET /external-link/task/:taskId
Assert<Same<Api["external-link"]["task"][":taskId"]["$get"], Old["external-link"]["task"][":taskId"]["$get"]>>,
// GET /flag/mine
Assert<Same<Api["flag"]["mine"]["$get"], Old["flag"]["mine"]["$get"]>>,
// GET /flag/task/:taskId
Assert<Same<Api["flag"]["task"][":taskId"]["$get"], Old["flag"]["task"][":taskId"]["$get"]>>,
// GET /flag/type/board/:boardId
Assert<Same<Api["flag"]["type"]["board"][":boardId"]["$get"], Old["flag"]["type"]["board"][":boardId"]["$get"]>>,
// GET /gitea-integration/board/:boardId
Assert<Same<Api["gitea-integration"]["board"][":boardId"]["$get"], Old["gitea-integration"]["board"][":boardId"]["$get"]>>,
// GET /github-integration/app-info
Assert<Same<Api["github-integration"]["app-info"]["$get"], Old["github-integration"]["app-info"]["$get"]>>,
// GET /github-integration/board/:boardId
Assert<Same<Api["github-integration"]["board"][":boardId"]["$get"], Old["github-integration"]["board"][":boardId"]["$get"]>>,
// GET /github-integration/repositories
Assert<Same<Api["github-integration"]["repositories"]["$get"], Old["github-integration"]["repositories"]["$get"]>>,
// GET /initiative
Assert<Same<Api["initiative"]["$get"], Old["initiative"]["$get"]>>,
// GET /initiative/:id
Assert<Same<Api["initiative"][":id"]["$get"], Old["initiative"][":id"]["$get"]>>,
// GET /initiative/:id/eligible-projects
Assert<Same<Api["initiative"][":id"]["eligible-projects"]["$get"], Old["initiative"][":id"]["eligible-projects"]["$get"]>>,
// GET /initiative/digest
Assert<Same<Api["initiative"]["digest"]["$get"], Old["initiative"]["digest"]["$get"]>>,
// GET /initiative/resolve/:slug
Assert<Same<Api["initiative"]["resolve"][":slug"]["$get"], Old["initiative"]["resolve"][":slug"]["$get"]>>,
// GET /invitation/pending
Assert<Same<Api["invitation"]["pending"]["$get"], Old["invitation"]["pending"]["$get"]>>,
// GET /invitation/public/:id
Assert<Same<Api["invitation"]["public"][":id"]["$get"], Old["invitation"]["public"][":id"]["$get"]>>,
// GET /label/organization/:organizationId
Assert<Same<Api["label"]["organization"][":organizationId"]["$get"], Old["label"]["organization"][":organizationId"]["$get"]>>,
// GET /label/task/:taskId
Assert<Same<Api["label"]["task"][":taskId"]["$get"], Old["label"]["task"][":taskId"]["$get"]>>,
// GET /milestone/board/:boardId
Assert<Same<Api["milestone"]["board"][":boardId"]["$get"], Old["milestone"]["board"][":boardId"]["$get"]>>,
// GET /milestone/board/:boardId/:id
Assert<Same<Api["milestone"]["board"][":boardId"][":id"]["$get"], Old["milestone"]["board"][":boardId"][":id"]["$get"]>>,
// GET /notification
Assert<Same<Api["notification"]["$get"], Old["notification"]["$get"]>>,
// GET /notification/unread-count
Assert<Same<Api["notification"]["unread-count"]["$get"], Old["notification"]["unread-count"]["$get"]>>,
// GET /oauth/id-token
Assert<Same<Api["oauth"]["id-token"]["$get"], Old["oauth"]["id-token"]["$get"]>>,
// GET /project
Assert<Same<Api["project"]["$get"], Old["project"]["$get"]>>,
// GET /project/:id
Assert<Same<Api["project"][":id"]["$get"], Old["project"][":id"]["$get"]>>,
// GET /project/:id/milestones
Assert<Same<Api["project"][":id"]["milestones"]["$get"], Old["project"][":id"]["milestones"]["$get"]>>,
// GET /project/:id/resources
Assert<Same<Api["project"][":id"]["resources"]["$get"], Old["project"][":id"]["resources"]["$get"]>>,
// GET /project/:id/tickets
Assert<Same<Api["project"][":id"]["tickets"]["$get"], Old["project"][":id"]["tickets"]["$get"]>>,
// GET /project/:id/updates
Assert<Same<Api["project"][":id"]["updates"]["$get"], Old["project"][":id"]["updates"]["$get"]>>,
// GET /project/resolve
Assert<Same<Api["project"]["resolve"]["$get"], Old["project"]["resolve"]["$get"]>>,
// GET /project/sidebar
Assert<Same<Api["project"]["sidebar"]["$get"], Old["project"]["sidebar"]["$get"]>>,
// GET /public-board/:id
Assert<Same<Api["public-board"][":id"]["$get"], Old["public-board"][":id"]["$get"]>>,
// GET /search
Assert<Same<Api["search"]["$get"], Old["search"]["$get"]>>,
// GET /task-relation/:taskId
Assert<Same<Api["task-relation"][":taskId"]["$get"], Old["task-relation"][":taskId"]["$get"]>>,
// GET /task-relation/board/:boardId
Assert<Same<Api["task-relation"]["board"][":boardId"]["$get"], Old["task-relation"]["board"][":boardId"]["$get"]>>,
// GET /task/:id
Assert<Same<Api["task"][":id"]["$get"], Old["task"][":id"]["$get"]>>,
// GET /task/export/:boardId
Assert<Same<Api["task"]["export"][":boardId"]["$get"], Old["task"]["export"][":boardId"]["$get"]>>,
// GET /task/following/:id
Assert<Same<Api["task"]["following"][":id"]["$get"], Old["task"]["following"][":id"]["$get"]>>,
// GET /task/my-tasks
Assert<Same<Api["task"]["my-tasks"]["$get"], Old["task"]["my-tasks"]["$get"]>>,
// GET /task/tasks/:boardId
Assert<Same<Api["task"]["tasks"][":boardId"]["$get"], Old["task"]["tasks"][":boardId"]["$get"]>>,
// GET /task/trash/organization/:organizationId
Assert<Same<Api["task"]["trash"]["organization"][":organizationId"]["$get"], Old["task"]["trash"]["organization"][":organizationId"]["$get"]>>,
// GET /time-entry/task/:taskId
Assert<Same<Api["time-entry"]["task"][":taskId"]["$get"], Old["time-entry"]["task"][":taskId"]["$get"]>>,
// GET /workflow-rule/:boardId
Assert<Same<Api["workflow-rule"][":boardId"]["$get"], Old["workflow-rule"][":boardId"]["$get"]>>,
// PATCH /gitea-integration/board/:boardId
Assert<Same<Api["gitea-integration"]["board"][":boardId"]["$patch"], Old["gitea-integration"]["board"][":boardId"]["$patch"]>>,
// PATCH /github-integration/board/:boardId
Assert<Same<Api["github-integration"]["board"][":boardId"]["$patch"], Old["github-integration"]["board"][":boardId"]["$patch"]>>,
// PATCH /initiative/:id
Assert<Same<Api["initiative"][":id"]["$patch"], Old["initiative"][":id"]["$patch"]>>,
// PATCH /notification/:id/read
Assert<Same<Api["notification"][":id"]["read"]["$patch"], Old["notification"][":id"]["read"]["$patch"]>>,
// PATCH /notification/:id/unread
Assert<Same<Api["notification"][":id"]["unread"]["$patch"], Old["notification"][":id"]["unread"]["$patch"]>>,
// PATCH /notification/read-all
Assert<Same<Api["notification"]["read-all"]["$patch"], Old["notification"]["read-all"]["$patch"]>>,
// PATCH /repo/:id
Assert<Same<Api["repo"][":id"]["$patch"], Old["repo"][":id"]["$patch"]>>,
// PATCH /task/bulk
Assert<Same<Api["task"]["bulk"]["$patch"], Old["task"]["bulk"]["$patch"]>>,
// PATCH /task/reorder/:boardId
Assert<Same<Api["task"]["reorder"][":boardId"]["$patch"], Old["task"]["reorder"][":boardId"]["$patch"]>>,
// POST /activity/comment
Assert<Same<Api["activity"]["comment"]["$post"], Old["activity"]["comment"]["$post"]>>,
// POST /board
Assert<Same<Api["board"]["$post"], Old["board"]["$post"]>>,
// POST /column/:boardId
Assert<Same<Api["column"][":boardId"]["$post"], Old["column"][":boardId"]["$post"]>>,
// POST /external-link
Assert<Same<Api["external-link"]["$post"], Old["external-link"]["$post"]>>,
// POST /flag/:id/resolve
Assert<Same<Api["flag"][":id"]["resolve"]["$post"], Old["flag"][":id"]["resolve"]["$post"]>>,
// POST /flag/task/:taskId
Assert<Same<Api["flag"]["task"][":taskId"]["$post"], Old["flag"]["task"][":taskId"]["$post"]>>,
// POST /gitea-integration/board/:boardId
Assert<Same<Api["gitea-integration"]["board"][":boardId"]["$post"], Old["gitea-integration"]["board"][":boardId"]["$post"]>>,
// POST /gitea-integration/import-issues
Assert<Same<Api["gitea-integration"]["import-issues"]["$post"], Old["gitea-integration"]["import-issues"]["$post"]>>,
// POST /gitea-integration/repositories
Assert<Same<Api["gitea-integration"]["repositories"]["$post"], Old["gitea-integration"]["repositories"]["$post"]>>,
// POST /gitea-integration/verify
Assert<Same<Api["gitea-integration"]["verify"]["$post"], Old["gitea-integration"]["verify"]["$post"]>>,
// POST /github-integration/board/:boardId
Assert<Same<Api["github-integration"]["board"][":boardId"]["$post"], Old["github-integration"]["board"][":boardId"]["$post"]>>,
// POST /github-integration/import-issues
Assert<Same<Api["github-integration"]["import-issues"]["$post"], Old["github-integration"]["import-issues"]["$post"]>>,
// POST /github-integration/verify
Assert<Same<Api["github-integration"]["verify"]["$post"], Old["github-integration"]["verify"]["$post"]>>,
// POST /initiative
Assert<Same<Api["initiative"]["$post"], Old["initiative"]["$post"]>>,
// POST /initiative/:id/resources
Assert<Same<Api["initiative"][":id"]["resources"]["$post"], Old["initiative"][":id"]["resources"]["$post"]>>,
// POST /initiative/:id/updates
Assert<Same<Api["initiative"][":id"]["updates"]["$post"], Old["initiative"][":id"]["updates"]["$post"]>>,
// POST /label
Assert<Same<Api["label"]["$post"], Old["label"]["$post"]>>,
// POST /project
Assert<Same<Api["project"]["$post"], Old["project"]["$post"]>>,
// POST /project/:id/milestones
Assert<Same<Api["project"][":id"]["milestones"]["$post"], Old["project"][":id"]["milestones"]["$post"]>>,
// POST /project/:id/resources
Assert<Same<Api["project"][":id"]["resources"]["$post"], Old["project"][":id"]["resources"]["$post"]>>,
// POST /project/:id/tickets
Assert<Same<Api["project"][":id"]["tickets"]["$post"], Old["project"][":id"]["tickets"]["$post"]>>,
// POST /project/:id/updates
Assert<Same<Api["project"][":id"]["updates"]["$post"], Old["project"][":id"]["updates"]["$post"]>>,
// POST /task-relation
Assert<Same<Api["task-relation"]["$post"], Old["task-relation"]["$post"]>>,
// POST /task/:boardId
Assert<Same<Api["task"][":boardId"]["$post"], Old["task"][":boardId"]["$post"]>>,
// POST /task/image-upload/:id/finalize
Assert<Same<Api["task"]["image-upload"][":id"]["finalize"]["$post"], Old["task"]["image-upload"][":id"]["finalize"]["$post"]>>,
// POST /task/import/:boardId
Assert<Same<Api["task"]["import"][":boardId"]["$post"], Old["task"]["import"][":boardId"]["$post"]>>,
// POST /task/trash/:id/restore
Assert<Same<Api["task"]["trash"][":id"]["restore"]["$post"], Old["task"]["trash"][":id"]["restore"]["$post"]>>,
// POST /time-entry
Assert<Same<Api["time-entry"]["$post"], Old["time-entry"]["$post"]>>,
// PUT /activity/comment
Assert<Same<Api["activity"]["comment"]["$put"], Old["activity"]["comment"]["$put"]>>,
// PUT /board/:id
Assert<Same<Api["board"][":id"]["$put"], Old["board"][":id"]["$put"]>>,
// PUT /board/:id/archive
Assert<Same<Api["board"][":id"]["archive"]["$put"], Old["board"][":id"]["archive"]["$put"]>>,
// PUT /column/:id
Assert<Same<Api["column"][":id"]["$put"], Old["column"][":id"]["$put"]>>,
// PUT /column/reorder/:boardId
Assert<Same<Api["column"]["reorder"][":boardId"]["$put"], Old["column"]["reorder"][":boardId"]["$put"]>>,
// PUT /initiative/:id/projects
Assert<Same<Api["initiative"][":id"]["projects"]["$put"], Old["initiative"][":id"]["projects"]["$put"]>>,
// PUT /label/:id
Assert<Same<Api["label"][":id"]["$put"], Old["label"][":id"]["$put"]>>,
// PUT /milestone/board/:boardId/:id
Assert<Same<Api["milestone"]["board"][":boardId"][":id"]["$put"], Old["milestone"]["board"][":boardId"][":id"]["$put"]>>,
// PUT /milestone/board/:boardId/task/:taskId
Assert<Same<Api["milestone"]["board"][":boardId"]["task"][":taskId"]["$put"], Old["milestone"]["board"][":boardId"]["task"][":taskId"]["$put"]>>,
// PUT /organization/:organizationId/avatar
Assert<Same<Api["organization"][":organizationId"]["avatar"]["$put"], Old["organization"][":organizationId"]["avatar"]["$put"]>>,
// PUT /project/:id
Assert<Same<Api["project"][":id"]["$put"], Old["project"][":id"]["$put"]>>,
// PUT /project/:id/archive
Assert<Same<Api["project"][":id"]["archive"]["$put"], Old["project"][":id"]["archive"]["$put"]>>,
// PUT /project/:id/milestones/:milestoneId
Assert<Same<Api["project"][":id"]["milestones"][":milestoneId"]["$put"], Old["project"][":id"]["milestones"][":milestoneId"]["$put"]>>,
// PUT /project/:id/milestones/:milestoneId/complete
Assert<Same<Api["project"][":id"]["milestones"][":milestoneId"]["complete"]["$put"], Old["project"][":id"]["milestones"][":milestoneId"]["complete"]["$put"]>>,
// PUT /project/:id/milestones/:milestoneId/reopen
Assert<Same<Api["project"][":id"]["milestones"][":milestoneId"]["reopen"]["$put"], Old["project"][":id"]["milestones"][":milestoneId"]["reopen"]["$put"]>>,
// PUT /project/:id/resources/:linkId
Assert<Same<Api["project"][":id"]["resources"][":linkId"]["$put"], Old["project"][":id"]["resources"][":linkId"]["$put"]>>,
// PUT /project/:id/slug
Assert<Same<Api["project"][":id"]["slug"]["$put"], Old["project"][":id"]["slug"]["$put"]>>,
// PUT /project/:id/tickets/:taskId
Assert<Same<Api["project"][":id"]["tickets"][":taskId"]["$put"], Old["project"][":id"]["tickets"][":taskId"]["$put"]>>,
// PUT /project/:id/unarchive
Assert<Same<Api["project"][":id"]["unarchive"]["$put"], Old["project"][":id"]["unarchive"]["$put"]>>,
// PUT /project/:id/updates/:updateId
Assert<Same<Api["project"][":id"]["updates"][":updateId"]["$put"], Old["project"][":id"]["updates"][":updateId"]["$put"]>>,
// PUT /task/:id
Assert<Same<Api["task"][":id"]["$put"], Old["task"][":id"]["$put"]>>,
// PUT /task/archived/:id
Assert<Same<Api["task"]["archived"][":id"]["$put"], Old["task"]["archived"][":id"]["$put"]>>,
// PUT /task/assignee/:id
Assert<Same<Api["task"]["assignee"][":id"]["$put"], Old["task"]["assignee"][":id"]["$put"]>>,
// PUT /task/description/:id
Assert<Same<Api["task"]["description"][":id"]["$put"], Old["task"]["description"][":id"]["$put"]>>,
// PUT /task/due-date/:id
Assert<Same<Api["task"]["due-date"][":id"]["$put"], Old["task"]["due-date"][":id"]["$put"]>>,
// PUT /task/following/:id
Assert<Same<Api["task"]["following"][":id"]["$put"], Old["task"]["following"][":id"]["$put"]>>,
// PUT /task/image-upload/:id
Assert<Same<Api["task"]["image-upload"][":id"]["$put"], Old["task"]["image-upload"][":id"]["$put"]>>,
// PUT /task/move/:id
Assert<Same<Api["task"]["move"][":id"]["$put"], Old["task"]["move"][":id"]["$put"]>>,
// PUT /task/priority/:id
Assert<Same<Api["task"]["priority"][":id"]["$put"], Old["task"]["priority"][":id"]["$put"]>>,
// PUT /task/status/:id
Assert<Same<Api["task"]["status"][":id"]["$put"], Old["task"]["status"][":id"]["$put"]>>,
// PUT /task/title/:id
Assert<Same<Api["task"]["title"][":id"]["$put"], Old["task"]["title"][":id"]["$put"]>>,
// PUT /team/:teamId/avatar
Assert<Same<Api["team"][":teamId"]["avatar"]["$put"], Old["team"][":teamId"]["avatar"]["$put"]>>,
// PUT /time-entry/:id
Assert<Same<Api["time-entry"][":id"]["$put"], Old["time-entry"][":id"]["$put"]>>,
// PUT /user/avatar
Assert<Same<Api["user"]["avatar"]["$put"], Old["user"]["avatar"]["$put"]>>,
// PUT /workflow-rule/:boardId
Assert<Same<Api["workflow-rule"][":boardId"]["$put"], Old["workflow-rule"][":boardId"]["$put"]>>,
];
