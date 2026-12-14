import type { StorageRuntimeStatus } from "@/lib/studio/types";

export function StorageStatusBanner({
  storageStatus,
}: {
  storageStatus: StorageRuntimeStatus;
}) {
  return (
    <aside
      aria-label="Estado del adaptador de almacenamiento"
      className="rounded-2xl border border-amber-300/30 bg-amber-300/[0.06] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-amber-200">
          Almacenamiento desacoplado · Modo local determinista (Opción B)
        </p>
        <span className="rounded-full border border-amber-300/35 bg-amber-300/10 px-3 py-0.5 text-[11px] font-medium text-amber-200">
          ADR Object Storage pendiente
        </span>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-300">
        {storageStatus.disclaimer}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <span className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 text-[11px] text-emerald-200">
          Activo: {storageStatus.activeProvider} (solo desarrollo/pruebas)
        </span>
        {storageStatus.futureContracts.map((contract) => (
          <span
            key={contract.providerCode}
            className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-slate-400"
          >
            Contrato reservado: {contract.displayName} (sin implementar)
          </span>
        ))}
      </div>
    </aside>
  );
}
