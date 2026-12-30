import BarrelSection from './components/BarrelSection';
import Nav from './components/Nav';
import HeroSection from './components/HeroSection';
import MigrationSection from './components/MigrationSection';
import TourSection from './components/TourSection';
import SourceSection from './components/SourceSection';
import CommunitySection from './components/CommunitySection';
import Footer from './components/Footer';

export default function LandingApp() {
  return (
    <div className="min-h-screen text-foreground">
      {/* One night sky behind the whole page */}
      <div aria-hidden className="brand-night pointer-events-none fixed inset-0 -z-10" />
      <Nav />
      <main>
        <HeroSection />
        <div className="landing-chapters">
          <TourSection />
          <BarrelSection />
          <CommunitySection />
          <MigrationSection />
        </div>
        <SourceSection />
      </main>
      <Footer />
    </div>
  );
}
