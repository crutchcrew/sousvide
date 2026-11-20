import type { TestDb } from '#tests/setup/db'

export interface DbFactoryParams<T> {
	db?: TestDb
	attributes?: (sequence: number) => Partial<T>
}
