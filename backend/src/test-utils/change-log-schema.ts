import Ajv2020, { ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export const CHANGE_LOG_SCHEMA_DIR = join(
  __dirname,
  '../../contracts/cloud/schemas/change-log/v1',
);

export const changeLogSchemaFiles = () =>
  readdirSync(CHANGE_LOG_SCHEMA_DIR)
    .filter((file) => file.endsWith('.schema.json'))
    .sort();

let ajv: Ajv2020 | null = null;

const loadAjv = () => {
  if (ajv) return ajv;
  const instance = new Ajv2020({ allErrors: true, allowUnionTypes: true });
  addFormats(instance);
  for (const file of changeLogSchemaFiles()) {
    const schema = JSON.parse(
      readFileSync(join(CHANGE_LOG_SCHEMA_DIR, file), 'utf8'),
    );
    instance.addSchema(schema, file);
  }
  ajv = instance;
  return instance;
};

export const changeLogValidator = (file: string): ValidateFunction => {
  const validate = loadAjv().getSchema(file);
  if (!validate) throw new Error(`No change-log schema named ${file}`);
  return validate;
};

/** The schema errors of a value, as readable lines; empty when it is valid */
export const changeLogErrors = (file: string, value: unknown): string[] => {
  const validate = changeLogValidator(file);
  if (validate(value)) return [];
  return (validate.errors ?? []).map((error) =>
    `${error.instancePath || '/'} ${error.message ?? ''}`.trim(),
  );
};
