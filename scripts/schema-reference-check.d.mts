export type DatabaseSchema = Map<string, Set<string>>;

export function schemaFromMigrations(migrations: string[]): DatabaseSchema;
export function checkSourceText(
  file: string,
  text: string,
  schema: DatabaseSchema,
): string[];
export function checkRepository(root?: string): string[];
