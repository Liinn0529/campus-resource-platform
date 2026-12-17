"""Regression for skipped main publish in Actions run 49736174045."""
import unittest
from pathlib import Path
import yaml


class Delivery(unittest.TestCase):
    def setUp(self):
        self.jobs = yaml.safe_load(Path(".github/workflows/ci.yml").read_text())["jobs"]

    def test_push_ancestors_are_not_pr_only(self):
        # An implicitly success()-guarded job can inherit a skipped ancestor.
        gate = self.jobs["quality-gate"]
        self.assertIn("commit-lint", gate["needs"])
        for job in gate["needs"]:
            self.assertNotIn("if", self.jobs[job], f"{job} may skip the delivery chain on push")
        lint = self.jobs["commit-lint"]
        title = next(s for s in lint["steps"] if "Conventional Commits" in s.get("name", ""))
        self.assertEqual(title["if"], "github.event_name == 'pull_request'")

    def test_publish_and_deploy_are_gated(self):
        for name, upstream in [("publish", "quality-gate"), ("deploy", "publish")]:
            job = self.jobs[name]
            self.assertEqual(job["needs"], upstream)
            self.assertEqual(job.get("if"), f"!cancelled() && github.event_name == 'push' && needs.{upstream}.result == 'success'")

    def test_deploy_inherits_secrets_and_exposes_nginx_conf(self):
        self.assertEqual(self.jobs["deploy"].get("secrets"), "inherit")
        ship = Path("deploy/huawei/ship.sh").read_text(encoding="utf-8")
        self.assertIn("chmod 644 '$dir/deploy/huawei/nginx.conf'", ship)


if __name__ == "__main__":
    unittest.main()
