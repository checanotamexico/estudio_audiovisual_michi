// El worker legado dependía de `episodes` y columnas de cápsula/costo que no
// existen en las migraciones. Se mantiene el punto de entrada desactivado hasta
// implementar el flujo sobre editions → rundown_segments → capsule_versions →
// deliverable_versions, usando jobs/RPC existentes y sin transiciones directas.
throw new Error(
  "Render worker desactivado: debe adaptarse al esquema versionado antes de ejecutar trabajos.",
);
