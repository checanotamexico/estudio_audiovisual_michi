# Preparación del commit inicial

## Mensaje
`chore: initialize audiovisual studio foundation`

## Pasos sugeridos en Windows PowerShell
1. Descomprimir este paquete en una carpeta limpia.
2. Abrir PowerShell en la carpeta del proyecto.
3. Ejecutar `npm install` y revisar los cambios del lockfile.
4. Copiar `.env.example` a `.env.local` y completar las variables públicas de Supabase.
5. Ejecutar `npm run lint`, `npm run typecheck`, `npm run test` y `npm run build`.
6. Inicializar Git si la carpeta no tiene `.git`: `git init`.
7. Configurar remoto: `git remote add origin https://github.com/checanotamexico/estudio_audiovisual_michi.git`
8. Revisar `git status` y el contenido de `.env.local` (no debe agregarse).
9. Crear rama inicial `main` si aún no existe y realizar el commit.
10. `git push -u origin main`.

No ejecutar `git push --force`. Si GitHub ya contiene un README/commit creado desde la web, detenerse y reconciliar historiales antes de subir.

## Después del push
- Confirmar que GitHub muestra el commit y que CI termina correctamente.
- En Vercel, importar/conectar el repositorio y configurar las variables públicas de Supabase.
- Ejecutar el primer despliegue y revisar logs.
- No considerar el sistema listo para producción: faltan auth, esquema, RLS, flujos, worker y pruebas integrales.
