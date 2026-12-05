import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const projects = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/projects' }),
	schema: z.object({
		title: z.string(),
		repo: z.string().url(),
		status: z.enum(['maintenance', 'in-development', 'active']),
		descriptionEs: z.string(),
		descriptionEn: z.string(),
		stack: z.array(z.string()).default([]),
		order: z.number().default(0),
	}),
});

export const collections = { projects };
