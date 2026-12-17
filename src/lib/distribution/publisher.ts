/**
 * Distribution is deliberately disabled. The current schema has no RPC for
 * claiming/dispatching/reconciling a publication. Direct status updates would
 * bypass the publication fencing and approval controls, so callers must use
 * the future database-backed dispatcher rather than writing states here.
 */
export async function executeAuthorizedDistribution(_editionId: string): Promise<never> {
  void _editionId;
  throw new Error(
    "Distribución desactivada: el esquema actual no ofrece una RPC de despacho con confirmación remota.",
  );
}
