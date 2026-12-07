# Haskell code style

This manifest is portable across Haskell projects. Copy it with
[fourmolu.yaml](fourmolu.yaml), then connect the checks to the destination
project's build and CI. Select tool versions compatible with that project's
compiler and review its existing lint exceptions separately.

## Layout and naming

- Use four spaces for indentation and aim for lines within 100 columns.
- Let Fourmolu define expression, declaration, record, import, and export layout.
- Use `camelCase` for functions and variables and `PascalCase` for types and
  constructors. Preserve foreign names at integration boundaries.
- Prefer clear pattern matches and guards. Keep point-free expressions easy to
  read without reconstructing several arguments mentally.

## Types and modules

- Give modules explicit export lists and top-level functions type signatures.
- Keep imports organized. Prefer qualified imports or focused import lists when
  they make dependencies clearer.
- Express domain rules in types and pure functions. Use newtypes for distinct
  identities and closed sums for finite alternatives.
- Keep effects and platform dependencies at clear boundaries. Keep CPP local to
  those boundaries.
- Prefer total operations. A partial library operation needs a locally evident
  precondition, such as a preceding nonempty-list pattern match.
- Declare the language edition and compiler options in the build manifest.
  Enable extensions deliberately where they improve the code.

## Comments

Use brief comments for constraints, ownership, or reasoning the code cannot
express. Document public contracts when their types and names leave something
important unstated. Keep historical discussion in design or issue records.

## Automated checks

- Pin the compiler, package index, formatter, and linter in the project. Keep
  development tools separate from application dependencies.
- Use Fourmolu for formatting and HLint for suggestions. Keep the formatter's
  syntax-tree equivalence and idempotence checks enabled.
- Enable compiler warnings in the build manifest, including `-Wall` and
  `-Werror=incomplete-patterns`. Retain the project's additional warning policy.
- Cover owned Haskell sources and tests, including supported CPP branches.
  Preserve the conventions of generated and vendored sources at their owners.
- Provide separate formatting and non-mutating check commands. Require lint,
  formatting, and compiler checks in CI; missing required tools fail the check.
- Review lint suggestions against types, laziness, and resource lifetimes.
  Compile and test accepted changes. Scope suppressions to verified false
  positives or deliberate behavior and record the reason beside the exception.
- Keep checks usable offline after an explicit tool bootstrap.

## References

These conventions draw on [Google's Haskell style guide](https://google.github.io/styleguide/haskellguide.html),
[HLint's documentation](https://github.com/ndmitchell/hlint#readme), and
[Fourmolu's configuration](https://fourmolu.github.io/config/).
