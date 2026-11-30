import Link from 'next/link';
import type { MarketingLocale } from '../../lib/marketing-i18n';
import { FaqAccordion } from './faq-accordion';
import { HeroEngineStrip, InteractiveProductSandbox } from './interactive-product-sandbox';
import { JsonLdScript } from './json-ld-script';
import { HOME_FAQ_ITEMS, HOME_PAGE_COPY, buildHomeJsonLdSchemas } from './marketing-home-data';
import { MarketingSonarBackdrop } from './marketing-sonar-backdrop';

export function MarketingHomePage({ locale }: { locale: MarketingLocale }) {
  const copy = HOME_PAGE_COPY[locale];
  const faqItems = HOME_FAQ_ITEMS[locale];
  const schemas = buildHomeJsonLdSchemas(locale);

  return (
    <div className="gm-mkt-home" data-locale={locale}>
      <JsonLdScript id={`gm-jsonld-org-${locale}`} data={schemas.organization} />
      <JsonLdScript id={`gm-jsonld-app-${locale}`} data={schemas.softwareApplication} />
      <JsonLdScript id={`gm-jsonld-faq-${locale}`} data={schemas.faqPage} />

      {/* 1. Centered Monumental Hero + Integrated Interactive Workbench Stage */}
      <section className="gm-mkt-hero-stage">
        <MarketingSonarBackdrop />

        <div className="gm-mkt-container gm-mkt-hero-content">
          <div className="gm-mkt-hero-inner">
            <h1 className="gm-mkt-hero-title">{copy.heroTitle}</h1>
            <p className="gm-mkt-hero-sub">{copy.heroSubtitle}</p>
            <div className="gm-mkt-hero-action">
              <Link
                href={copy.primaryCta.href}
                className="gm-mkt-btn gm-mkt-btn-primary gm-mkt-btn-lg"
                data-testid="hero-primary-cta"
              >
                {copy.primaryCta.label}
              </Link>
            </div>
          </div>

          <div id="sandbox" className="gm-mkt-stage-anchor">
            <div className="gm-mkt-workbench-frame">
              <HeroEngineStrip locale={locale} />
              <InteractiveProductSandbox locale={locale} />
            </div>
          </div>
        </div>
      </section>

      {/* 2. 4-Step Architectural Pipeline */}
      <section id="workflow" className="gm-mkt-section">
        <div className="gm-mkt-container">
          <div className="gm-mkt-section-head">
            <h2 className="gm-mkt-h2">{copy.workflowTitle}</h2>
            <p className="gm-mkt-lead">{copy.workflowSubtitle}</p>
          </div>

          <div className="gm-mkt-pipeline">
            {copy.workflowSteps.map((step) => (
              <article key={step.step} className="gm-mkt-pipeline-step">
                <span className="gm-mkt-pipeline-num gm-num">{step.step}</span>
                <h3 className="gm-mkt-item-title">{step.title}</h3>
                <p className="gm-mkt-item-desc">{step.description}</p>
                <ul className="gm-mkt-pipeline-notes">
                  {step.highlights.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Connector Ecosystem & Live GA v2.2 Capabilities */}
      <section className="gm-mkt-section">
        <div className="gm-mkt-container">
          <div className="gm-mkt-editorial-split">
            <div className="gm-mkt-sticky-head">
              <h2 className="gm-mkt-h2">{copy.connectorsTitle}</h2>
              <p className="gm-mkt-lead">{copy.connectorsSubtitle}</p>
            </div>

            <div className="gm-mkt-spec-ledger">
              {copy.connectors.map((group) => (
                <article key={group.title} className="gm-mkt-spec-row">
                  <span className="gm-mkt-spec-kicker">{group.tier}</span>
                  <h3 className="gm-mkt-item-title">{group.title}</h3>
                  <p className="gm-mkt-item-desc">{group.description}</p>
                  <ul className="gm-mkt-inline-list">
                    {group.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </article>
              ))}

              <aside
                className="gm-mkt-spec-row gm-mkt-spec-row-highlight"
                data-testid="v22-roadmap-banner"
              >
                <span className="gm-mkt-spec-kicker">{copy.roadmapBadge}</span>
                <h3 className="gm-mkt-item-title">{copy.roadmapTitle}</h3>
                <p className="gm-mkt-item-desc">{copy.roadmapDescription}</p>
                <ul className="gm-mkt-inline-list">
                  {copy.roadmapItems.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </aside>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Production Governance — Open 2×2 Cross-Hairline Matrix */}
      <section className="gm-mkt-section">
        <div className="gm-mkt-container">
          <div className="gm-mkt-section-head">
            <h2 className="gm-mkt-h2">{copy.trustTitle}</h2>
            <p className="gm-mkt-lead">{copy.trustSubtitle}</p>
          </div>

          <div className="gm-mkt-hairline-matrix">
            {copy.trustCommitments.map((item) => (
              <article key={item.id} className="gm-mkt-matrix-cell">
                <h3 className="gm-mkt-item-title">{item.title}</h3>
                <p className="gm-mkt-item-desc">{item.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 5. FAQ — Asymmetric Sticky Split with Borderless Hairline Accordion */}
      <section id="faq" className="gm-mkt-section">
        <div className="gm-mkt-container">
          <div className="gm-mkt-editorial-split">
            <div className="gm-mkt-sticky-head">
              <h2 className="gm-mkt-h2">{copy.faqTitle}</h2>
              <p className="gm-mkt-lead">{copy.faqSubtitle}</p>
            </div>

            <FaqAccordion items={faqItems} defaultOpenIndex={0} />
          </div>
        </div>
      </section>

      {/* 6. Full-Bleed Phosphor Horizon Closing CTA */}
      <section className="gm-mkt-horizon-cta">
        <div className="gm-mkt-container">
          <div className="gm-mkt-horizon-inner">
            <h2 className="gm-mkt-h2">{copy.bottomCtaTitle}</h2>
            <p className="gm-mkt-lead">{copy.bottomCtaSubtitle}</p>
            <div className="gm-mkt-horizon-actions">
              <Link
                href={copy.bottomPrimaryCta.href}
                className="gm-mkt-btn gm-mkt-btn-primary gm-mkt-btn-lg"
              >
                {copy.bottomPrimaryCta.label}
              </Link>
              <Link href={copy.bottomPricingLink.href} className="gm-mkt-text-link">
                {copy.bottomPricingLink.label}
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
