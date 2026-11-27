"""Return metadata for one publicly accessible Instagram post."""
import json
import re
import sys


def get_media(post):
    if post.typename == "GraphSidecar":
        return [
            {
                "kind": "video" if node.is_video else "image",
                "url": (node.video_url if node.is_video else node.display_url) or "",
                "poster": node.display_url if node.is_video else "",
            }
            for node in post.get_sidecar_nodes()
        ]
    return [{
        "kind": "video" if post.is_video else "image",
        "url": (post.video_url if post.is_video else post.url) or "",
        "poster": post.url if post.is_video else "",
    }]


def resolve(shortcode):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", shortcode):
        return {"error": "invalid_link"}

    try:
        from instaloader import Instaloader, Post, exceptions
    except ImportError:
        return {"error": "missing_dependency"}

    try:
        loader = Instaloader(quiet=True, max_connection_attempts=1, request_timeout=12)
        post = Post.from_shortcode(loader.context, shortcode)
        return {
            "carousel": post.typename == "GraphSidecar",
            "owner": post.owner_username,
            "caption": post.caption or "",
            "files": get_media(post),
        }
    except (exceptions.LoginRequiredException, exceptions.PrivateProfileNotFollowedException,
            exceptions.QueryReturnedForbiddenException):
        return {"error": "restricted"}
    except (exceptions.QueryReturnedNotFoundException, exceptions.PostChangedException):
        return {"error": "not_found"}
    except exceptions.TooManyRequestsException:
        return {"error": "rate_limited"}
    except (exceptions.InstaloaderException, KeyError, TypeError, ValueError):
        return {"error": "upstream"}


if __name__ == "__main__":
    print(json.dumps(resolve(sys.argv[1] if len(sys.argv) == 2 else "")))
