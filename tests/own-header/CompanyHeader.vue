<script setup lang="ts">
/**
 * A company's own header, as its website would have it: a bar floating over
 * the top of the page, the company's links in it and a menu button on a
 * phone. Here it stands for the component a company brings (DESIGN.md,
 * "Bring your own header"); it takes the academy's links from academyNav as
 * one prop and renders them beside its own.
 */
import { ref } from "vue";
import type { AcademyNav } from "../../src/lib/academy-nav";

const props = defineProps<{ nav: AcademyNav }>();
const open = ref(false);
</script>

<template>
	<header class="bar" data-company-header>
		<div class="row">
			<a class="name" href="/">{{ props.nav.name }}</a>
			<button
				class="toggle"
				type="button"
				:aria-expanded="open"
				aria-controls="company-menu"
				@click="open = !open"
			>
				Menu
			</button>
			<div id="company-menu" class="menu" :class="{ open }">
				<nav aria-label="Academy">
					<a
						v-for="page in props.nav.pages"
						:key="page.href"
						:href="page.href"
						:aria-current="page.current ? 'page' : undefined"
						>{{ page.label }}</a
					>
				</nav>
				<nav v-if="props.nav.company.links.length" aria-label="Company">
					<a
						v-for="link in props.nav.company.links"
						:key="link.url"
						:href="link.url"
						data-astro-prefetch="false"
						>{{ link.label }}</a
					>
				</nav>
				<div class="account">
					<template v-if="props.nav.user">
						<span data-company-user>{{ props.nav.user.name }}</span>
						<form method="post" :action="props.nav.signOut">
							<button type="submit">Sign out</button>
						</form>
					</template>
					<a v-else :href="props.nav.signIn.href" data-astro-prefetch="false">{{
						props.nav.signIn.label
					}}</a>
				</div>
			</div>
		</div>
	</header>
</template>

<style scoped>
.bar {
	position: sticky;
	top: 0.75rem;
	z-index: 40;
	margin: 0.75rem auto 0;
	max-width: 68rem;
	padding: 0 1rem;
}
.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0.5rem 1.5rem;
	padding: 0.625rem 1rem;
	border: 1px solid var(--color-border);
	border-radius: 999px;
	background: var(--color-card);
	color: var(--color-foreground);
	box-shadow: 0 6px 24px rgb(0 0 0 / 0.08);
}
.name {
	font-weight: 700;
}
.menu,
nav,
.account {
	display: flex;
	align-items: center;
	gap: 1rem;
	font-size: 0.875rem;
}
.menu {
	flex: 1;
	justify-content: space-between;
}
a[aria-current="page"] {
	text-decoration: underline;
	text-underline-offset: 4px;
}
.account button {
	cursor: pointer;
	font-weight: 600;
}
.toggle {
	display: none;
	margin-left: auto;
	font-weight: 600;
}
@media (max-width: 639px) {
	.row {
		border-radius: 1rem;
	}
	.toggle {
		display: block;
	}
	.menu {
		display: none;
		flex-basis: 100%;
		padding: 0.5rem 0;
	}
	.menu.open {
		display: flex;
	}
	.menu,
	nav,
	.account {
		flex-direction: column;
		align-items: flex-start;
	}
}
</style>
