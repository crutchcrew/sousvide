import { env } from 'bun'

import { faker } from '@faker-js/faker'

faker.seed(20_261_004)

// Tests that import the real token service must not write a generated secret file into the working directory.
env.SOUSVIDE_AUTH_SECRETS ??= 'test-only-auth-secret-0123456789abcdef'
