`rtmpose_m_hand_fp16.tflite`: RTMPose-m, hand (21 landmarks, 256 x 256), OpenMMLab, Apache License 2.0. https://github.com/open-mmlab/mmpose/tree/main/projects/rtmpose

This is the LiteRT conversion published at https://huggingface.co/litert-community/RTMPose-Hand-LiteRT (Apache License 2.0, revision df8c080, file `rtmhand_fp16.tflite`) with one change, made by `tools/rtmpose_split.py`: the last convolution (7 x 7, 768 channels in) is split into two halves whose results are added. In one piece its weights need a texture 9408 pixels tall. WebGPU only promises 8192, and a device with that limit returns zeros without any error. The answers are the same to within rounding.

Jiang T. et al. (2023) RTMPose: Real-Time Multi-Person Pose Estimation based on MMPose. arXiv:2303.07399.
