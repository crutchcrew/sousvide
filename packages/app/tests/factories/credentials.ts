import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

export interface Credentials {
	username: string
	password: string
	displayName: string
}

export const credentialsFactory = Factory.define<Credentials>(() => ({
	username: faker.string.alphanumeric({ length: 20, casing: 'lower' }),
	password: faker.internet.password({ length: 24 }),
	displayName: faker.person.fullName().slice(0, 50),
}))
