import BarrelSection from './components/BarrelSection';
import Nav from './components/Nav';
import HeroSection from './components/HeroSection';
import StatsSection from './components/StatsSection';
import MigrationSection from './components/MigrationSection';
import TourSection from './components/TourSection';
import LocalSection from './components/LocalSection';
import SourceSection from './components/SourceSection';
import CommunitySection from './components/CommunitySection';
import Footer from './components/Footer';

/**
 * Stills in public/demo/ are screenshots of the live demo (demo.html, the synthetic 20k-hand
 * sample recorded by backend/tools/record_landing_demo.py), 1440x900 at 2x, cwebp -q 82:
 * home.webp is `demo.html?screen=/home`; stats / spots / review.webp are the tour's other stops at
 * 1240x780, 1.5x. Each has a `-ru` twin taken with `&lang=ru`.
 */
export default function LandingApp() {
  return (
    <div className="min-h-screen text-foreground">
      {/* One night sky behind the whole page */}
      <div aria-hidden className="brand-night pointer-events-none fixed inset-0 -z-10" />
      <Nav />
      <main>
        <HeroSection />
        <div className="flex flex-col gap-24 py-16 sm:gap-32 sm:py-24 lg:gap-40">
          <StatsSection />
          <MigrationSection />
          <TourSection />
          <BarrelSection />
          <LocalSection />
        </div>
        <SourceSection />
        <CommunitySection />
      </main>
      <Footer />
    </div>
  );
}
