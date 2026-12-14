import { Effect } from "effect";
import { Database } from "../../database/service";

/**
 * The label row for `id`, or undefined when missing.
 *
 * ponytail: the pre-migration code checked `!label` on the UN-awaited
 * findFirst promise (always truthy), so its 404 never fired and a missing
 * label returned undefined -> an empty 200. Behavior is preserved verbatim;
 * a real 404 here is a deliberate behavior change, owned by the owner, not
 * this migration.
 */
export const getLabelEffect = Effect.fn("label.getLabel")(function* (
  id: string,
) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db.query.labelTable.findFirst({
      where: (label, { eq: eqCol }) => eqCol(label.id, id),
    }),
  );
});

/** Promise boundary (same signature as before the migration). */
const getLabel = (id: string) => Effect.runPromise(getLabelEffect(id));

export default getLabel;
