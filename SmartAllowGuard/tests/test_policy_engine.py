import unittest

from smartallowguard.config_manager import normalize_allowed_folder
from smartallowguard.models import (
    ClickStrategy,
    DecisionOutcome,
    DetectedButton,
    DialogContext,
    GuardConfig,
    RateLimitConfig,
    Rect,
    SafeMode,
    ScreenRegion,
)
from smartallowguard.policy_engine import DeterministicPolicyEngine, RateLimiterState


def make_config(
    safe_mode: SafeMode = SafeMode.AUTO_ALLOW_MATCHING,
    dry_run: bool = False,
    allow_process_cwd_scope: bool = True,
) -> GuardConfig:
    return GuardConfig(
        allowed_folders=[r"C:\Projects\MyApp"],
        allowed_processes=["Code.exe", "devenv.exe"],
        allowed_screen_region=ScreenRegion(enabled=True, x=100, y=100, width=1200, height=800),
        allowed_button_texts=["Allow", "Allow access", "Yes", "Continue"],
        blocked_keywords=[
            "delete",
            "format",
            "uninstall",
            "firewall",
            "administrator",
            "registry",
            "credential",
            "password",
            "payment",
            "outside",
            "system32",
            "powershell -enc",
        ],
        safe_mode=safe_mode,
        dry_run=dry_run,
        allow_process_cwd_scope=allow_process_cwd_scope,
        click_strategy=ClickStrategy.UIA_NO_MOUSE_FIRST,
        respect_active_mouse=True,
        rate_limit=RateLimitConfig(
            min_cooldown_seconds=3.0,
            max_clicks_per_minute=3,
            same_dialog_cooldown_seconds=15.0,
        ),
    )


def make_dialog(
    process_name: str = "Code.exe",
    prompt_text: str = r"Do you trust files in C:\Projects\MyApp\src?",
    button_text: str = "Allow",
    btn_rect: Rect = Rect(450, 420, 540, 456),
    fingerprint: str = "fp_1",
    process_cwd: str = "",
) -> DialogContext:
    return DialogContext(
        hwnd=1001,
        process_name=process_name,
        process_path=rf"C:\Apps\{process_name}",
        window_title="Visual Studio Code",
        dialog_title="Workspace Trust",
        prompt_text=prompt_text,
        dialog_bounds=Rect(200, 200, 800, 600),
        candidate_buttons=(DetectedButton(text=button_text, rect=btn_rect),),
        fingerprint=fingerprint,
        process_cwd=process_cwd,
    )


class PolicyEngineTests(unittest.TestCase):
    def test_allows_matching_dialog_within_allowed_folder_and_region(self) -> None:
        engine = DeterministicPolicyEngine()
        decision = engine.evaluate(make_dialog(), make_config(), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.ALLOWED)
        self.assertEqual(decision.matched_folder, r"C:\Projects\MyApp")

    def test_allows_verified_process_cwd_when_dialog_omits_path(self) -> None:
        engine = DeterministicPolicyEngine()
        dlg = make_dialog(
            prompt_text="Allow terminal task to continue?",
            process_cwd=r"C:\Projects\MyApp\backend",
        )
        decision = engine.evaluate(dlg, make_config(allow_process_cwd_scope=True), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.ALLOWED)
        self.assertEqual(decision.matched_folder, r"C:\Projects\MyApp")

    def test_blocks_when_process_cwd_is_outside_allowed_folders(self) -> None:
        engine = DeterministicPolicyEngine()
        dlg = make_dialog(
            prompt_text="Allow terminal task to continue?",
            process_cwd=r"D:\OtherClient\repo",
        )
        decision = engine.evaluate(dlg, make_config(allow_process_cwd_scope=True), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.BLOCKED)
        self.assertIn("outside allowed_folders", decision.reason)

    def test_dry_run_never_returns_live_allowed(self) -> None:
        engine = DeterministicPolicyEngine()
        decision = engine.evaluate(make_dialog(), make_config(dry_run=True), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.DRY_RUN_MATCH)

    def test_ask_before_clicking_mode_prompts_user(self) -> None:
        engine = DeterministicPolicyEngine()
        decision = engine.evaluate(
            make_dialog(), make_config(safe_mode=SafeMode.ASK_BEFORE_CLICKING), now=100.0
        )
        self.assertEqual(decision.outcome, DecisionOutcome.ASK_USER)

    def test_blocks_unlisted_process(self) -> None:
        engine = DeterministicPolicyEngine()
        decision = engine.evaluate(make_dialog(process_name="explorer.exe"), make_config(), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.BLOCKED)
        self.assertIn("not in allowed_processes", decision.reason)

    def test_blocks_path_outside_allowed_folders(self) -> None:
        engine = DeterministicPolicyEngine()
        dlg = make_dialog(prompt_text=r"Allow write access to D:\Secrets\keys.txt?")
        decision = engine.evaluate(dlg, make_config(), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.BLOCKED)
        self.assertIn("outside allowed_folders", decision.reason)

    def test_blocks_path_traversal_attempt(self) -> None:
        engine = DeterministicPolicyEngine()
        dlg = make_dialog(prompt_text=r"Open C:\Projects\MyApp\..\OtherRepo\secret.env?")
        decision = engine.evaluate(dlg, make_config(), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.BLOCKED)
        self.assertIn("traversal", decision.reason.lower())

        with self.assertRaises(ValueError):
            normalize_allowed_folder(r"C:\Projects\..\Windows")

    def test_blocks_ambiguous_dialog_without_folder_path(self) -> None:
        engine = DeterministicPolicyEngine()
        dlg = make_dialog(prompt_text="Allow this extension to make changes?")
        decision = engine.evaluate(dlg, make_config(), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.BLOCKED)
        self.assertIn("ambiguous", decision.reason.lower())

    def test_blocks_high_risk_keywords_and_triggers_auto_pause(self) -> None:
        engine = DeterministicPolicyEngine()
        dlg = make_dialog(
            prompt_text=r"Run powershell -enc SQBuAHYAbwBrAGUA inside C:\Projects\MyApp?"
        )
        decision = engine.evaluate(dlg, make_config(), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.BLOCKED)
        self.assertTrue(decision.requires_auto_pause)

    def test_blocks_button_outside_allowed_screen_region(self) -> None:
        engine = DeterministicPolicyEngine()
        dlg = make_dialog(btn_rect=Rect(1400, 420, 1490, 456))
        dlg = DialogContext(
            hwnd=dlg.hwnd,
            process_name=dlg.process_name,
            process_path=dlg.process_path,
            window_title=dlg.window_title,
            dialog_title=dlg.dialog_title,
            prompt_text=dlg.prompt_text,
            dialog_bounds=Rect(200, 200, 1600, 700),
            candidate_buttons=dlg.candidate_buttons,
            fingerprint=dlg.fingerprint,
        )
        decision = engine.evaluate(dlg, make_config(), now=100.0)
        self.assertEqual(decision.outcome, DecisionOutcome.BLOCKED)
        self.assertIn("allowed_screen_region", decision.reason)

    def test_rate_limiter_blocks_click_loops(self) -> None:
        limiter = RateLimiterState()
        engine = DeterministicPolicyEngine(rate_limiter=limiter)
        cfg = make_config()

        d1 = engine.evaluate(make_dialog(fingerprint="fp_a"), cfg, now=100.0)
        self.assertEqual(d1.outcome, DecisionOutcome.ALLOWED)
        limiter.record_click("fp_a", now=100.0)

        d2 = engine.evaluate(make_dialog(fingerprint="fp_a"), cfg, now=101.0)
        self.assertEqual(d2.outcome, DecisionOutcome.BLOCKED)
        self.assertIn("Rate limit", d2.reason)

        d3 = engine.evaluate(make_dialog(fingerprint="fp_b"), cfg, now=104.0)
        self.assertEqual(d3.outcome, DecisionOutcome.ALLOWED)
        limiter.record_click("fp_b", now=104.0)

        d4 = engine.evaluate(make_dialog(fingerprint="fp_c"), cfg, now=108.0)
        self.assertEqual(d4.outcome, DecisionOutcome.ALLOWED)
        limiter.record_click("fp_c", now=108.0)

        d5 = engine.evaluate(make_dialog(fingerprint="fp_d"), cfg, now=112.0)
        self.assertEqual(d5.outcome, DecisionOutcome.BLOCKED)
        self.assertIn("Max clicks per minute", d5.reason)


if __name__ == "__main__":
    unittest.main()
