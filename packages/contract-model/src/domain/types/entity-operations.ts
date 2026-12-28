import type { EntityAction } from '../../schemas/intent.js';
import type { LocalizedContent } from './localized-content.js';

/**
 * What each generic record verb of an entity is for: the entity's `operations` in the semantic plane
 * (`entities.<name>.operations.<verb>.description`), per locale. Copy only the model reads; it never
 * enters the contract's version. A verb an action governs has none: the action's description is its owner.
 */
export type EntityOperationContent = Readonly<Partial<Record<EntityAction, LocalizedContent>>>;

/** The same, resolved for one locale: the sentence each tool and each prompt line carries. */
export type EntityOperationTexts = Readonly<Partial<Record<EntityAction, string>>>;
