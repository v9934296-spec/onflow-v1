import { useSkaterProfileStore } from "@/store/skaterProfileStore";
import { OnboardingFrame } from "@/ui/components/OnboardingFrame";

export default function GreetingScreen() {
  const dismiss = useSkaterProfileStore((s) => s.dismissWelcome);
  return (
    <OnboardingFrame
      title="Welcome to OnFlow"
      body="Choose a trick and film your first try. You can personalize your profile later."
      nextLabel="Start filming"
      onNext={dismiss}
      onSkip={dismiss}
    />
  );
}
