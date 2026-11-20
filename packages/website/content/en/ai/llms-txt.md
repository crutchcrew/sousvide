---
title: llms.txt
description: How language models and coding assistants can read the sousvide documentation as plain Markdown.
---

The documentation is available in formats meant for language models and coding assistants, following
the [llms.txt](https://llmstxt.org/) convention.

| File              | Content                                                                      |
| ----------------- | ---------------------------------------------------------------------------- |
| `/llms.txt`       | A short summary and a link to every page, with a one-line description each   |
| `/llms-full.txt`  | Every page in one file, in sidebar order, each with its title and source URL |
| `/docs/<page>.md` | One page as Markdown, with its title and description at the top              |

Links in these files are absolute. In `llms.txt` and the page files they point to the `.md` version of
each page; the `Source:` line of each page in `llms-full.txt` gives its web address.

## On the website and on an instance

The website serves these files for the latest release. Every instance serves the files for the
version it runs, at the same paths on its own origin. For example, an instance at
`https://sousvide.example.com` serves `https://sousvide.example.com/llms.txt`.

Access to an instance's files follows `/docs`: administrators can always read them, and everyone can
when `SOUSVIDE_PUBLIC_DOCS=true`. Otherwise a signed-out request for these files gets 401 (the
pages redirect to sign-in instead), and a signed-in user who isn't an admin gets 404. See
[endpoints](../reference/endpoints.md#docs).

## Using them

- Point an assistant at the `llms.txt` of the instance you run, so its answers match your version.
- Give a single page's `.md` URL to an assistant when you only need one topic.
- For an assistant that can run commands on your server, install the
  [Agent Skills](skills.md) instead; they tell it how to deploy, configure, operate and troubleshoot
  an instance.
