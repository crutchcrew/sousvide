import { accountCases } from './areas/account'
import { hiddenCases } from './areas/hidden'
import { invidiousCases } from './areas/invidious'
import { libraryCases } from './areas/library'
import { subscriptionsCases } from './areas/subscriptions'
/*
 * The M3 API areas the engine answers itself (`api:<area>`, engine/README.md, "The API routes"):
 * one read-heavy and one write-heavy case per area, the same requests whichever stack answers.
 */
import type { Case } from './case'
import { importsRead, importsWrite } from './imports-bench'

export const apiAreas: Case[] = [
	...hiddenCases,
	...subscriptionsCases,
	...libraryCases,
	...accountCases,
	importsRead,
	importsWrite,
	...invidiousCases,
]
